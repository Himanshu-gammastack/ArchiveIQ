
import os
import json
import uuid
import base64
from pathlib import Path

import ezdxf
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from pathlib import Path
from starlette.background import BackgroundTask
from generate_3d import generate_3D_plan


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

load_dotenv()

API_KEY = os.getenv("GEMINI_API_KEY")

if not API_KEY:
    raise RuntimeError("GEMINI_API_KEY is missing from .env")

client = genai.Client(api_key=API_KEY)

MODEL = "gemini-3.5-flash-lite"

OUTPUT_DIR = Path("generated")
OUTPUT_DIR.mkdir(exist_ok=True)

app = FastAPI(title="ArchiveIQ Design POC")

VASTU_FILE = Path(__file__).parent / "vastu.md"
vastu_context = ""

# --------------------------------------------------
# REQUEST AND DESIGN SCHEMAS
# --------------------------------------------------

class DesignRequest(BaseModel):
    query: str
    
class Room(BaseModel):
    name: str
    x: float
    y: float
    width: float
    length: float

class Opening(BaseModel):
    type: str
    wall: str
    position: float
    width: float
    room: str
    connects_to: str | None = None

class Floor(BaseModel):
    floor_number: int
    floor_name: str
    rooms: list[Room]
    openings: list[Opening] = []


class DesignSpecification(BaseModel):
    plot_width: float
    plot_length: float
    unit: str = "feet"
    floors: list[Floor]


# --------------------------------------------------
# GET VASTU CONTEXT 
# --------------------------------------------------

def wants_vastu(query: str) -> bool:
    query = query.lower()

    vastu_phrases = [
        "vastu",
        "vaastu",
        "vastu shastra",
        "vaastu shastra",
        "vastu compliant",
        "vastu compliance",
        "according to vastu",
        "as per vastu",
    ]

    return any(phrase in query for phrase in vastu_phrases)

def get_vastu_context(query: str) -> str:
    if not wants_vastu(query):
        return ""

    vastu_file = Path(__file__).parent / "vastu.md"

    if not vastu_file.exists():
        raise FileNotFoundError("vastu.md file not found")

    return vastu_file.read_text(encoding="utf-8")


# --------------------------------------------------
# GEMINI DESIGN GENERATION
# --------------------------------------------------

def generate_design(
    query: str,
    previous_design: dict | None = None,
    correction_error: str | None = None
) -> DesignSpecification:

    prompt = f"""
You are an experienced residential architect and multi-storey
architectural space-planning assistant.

Your task is to design a complete residential building based on
the user's requirements.

USER REQUIREMENTS:
{query}

==================================================
1. UNDERSTAND THE BUILDING REQUIREMENTS
==================================================

Identify:
- Plot width and length.
- Number of floors.
- Required bedrooms.
- Required bathrooms and attached bathrooms.
- Living, dining and kitchen requirements.
- Parking requirements.
- Balconies, terraces and other requested spaces.
- Special design preferences.

Interpret floor descriptions as follows:
- Ground floor only = one floor, floor_number 0.
- G+1 = ground floor and first floor.
- G+2 = ground floor, first floor and second floor.
- G+3 = ground floor and three upper floors.

If the number of floors is not specified, assume one floor.

All dimensions and coordinates must be in feet.

Preserve all explicitly requested requirements.

Do not silently remove rooms to make the design easier.


==================================================
2. PLAN THE COMPLETE BUILDING FIRST
==================================================

Before assigning coordinates, decide how the building should
be organized across all floors.

Distribute rooms according to their function and the user's
requirements.

PUBLIC SPACES:
- Entrance
- Living room
- Dining room
- Guest-accessible spaces

PRIVATE SPACES:
- Bedrooms
- Attached bathrooms
- Family lounge
- Private balconies

SERVICE SPACES:
- Kitchen
- Common bathrooms
- Utility spaces
- Storage

General planning preferences:

GROUND FLOOR:
- Provide a practical main entrance.
- Preferably place living and dining spaces near one another.
- Provide convenient kitchen access.
- Place bedrooms according to the user's requirements.
- Provide parking if requested.
- Provide access to the staircase.

UPPER FLOORS:
- Prefer bedrooms and private family spaces.
- Provide access to the staircase.
- Provide bathrooms according to the bedroom arrangement.
- Include balconies or terraces if requested.
- Avoid making upper floors inaccessible or disconnected.

These are preferences, not rigid rules. Adapt the arrangement
to the actual requirements.


==================================================
3. STAIRCASE AND VERTICAL CONNECTIVITY
==================================================

This is a critical multi-floor requirement.

- Every upper floor must have a staircase.
- The staircase must connect consecutive floors.
- Maintain the same staircase footprint on every floor.
- Keep its x, y, width and length identical across floors.
- Use the same room name: "Staircase".
- Do not place unrelated rooms over the staircase footprint.
- Keep the staircase accessible from the circulation area.
- Do not block staircase entrances.

For a single-floor house, include a staircase only if requested
or useful for the specified future expansion.

Do not create an upper floor without a connected staircase.


==================================================
4. ROOM DIMENSIONS AND SPATIAL RELATIONSHIPS
==================================================

Use practical room dimensions and proportions.

Approximate design guidance:

- Living room: 12 x 14 ft or larger.
- Master bedroom: 11 x 12 ft or larger.
- Secondary bedroom: 10 x 10 ft or larger.
- Kitchen: 8 x 10 ft or larger.
- Dining: 8 x 10 ft or larger.
- Bathroom: approximately 5 x 7 ft.
- Common passage: preferably 3 ft or wider.

These are guidelines, not mandatory dimensions.

Spatial relationships:

- Living room should be accessible from the entrance.
- Dining should be near the kitchen.
- Bedrooms should have reasonable privacy.
- Attached bathrooms should be adjacent to their bedrooms.
- Common bathrooms should be accessible from common areas.
- Avoid bathroom entrances directly facing dining or the main
  entrance wherever practical.
- Parking should have convenient access.
- Provide reasonable circulation between rooms.

Avoid creating isolated rooms or unnecessary leftover spaces.


==================================================
5. COORDINATE SYSTEM AND GEOMETRY
==================================================

Each floor uses the same rectangular plot dimensions.

Coordinate system:
- Origin (0,0) is the bottom-left corner.
- X increases from left to right.
- Y increases from bottom to top.
- Plot width extends along X.
- Plot length extends along Y.

Each room is an axis-aligned rectangle.

Room coordinates:
- x and y = bottom-left corner.
- width = horizontal dimension.
- length = vertical dimension.

Every room must satisfy:

x >= 0
y >= 0
x + width <= plot_width
y + length <= plot_length

All dimensions must be positive.

CRITICAL:
- No room interiors may overlap on the same floor.
- Rooms may share boundaries.
- Rooms on different floors may occupy the same coordinates.
- Keep rooms inside the plot.
- Avoid arbitrary gaps between rooms.
- Keep the arrangement compact and practical.
- Do not use negative coordinates.
- Do not duplicate rooms unnecessarily.

Do not generate independent random room positions.
Plan connected rectangular spaces.


==================================================
6. DOORS, WINDOWS AND ROOM CONNECTIVITY
==================================================

Plan room connectivity before placing openings. Doors must connect physically adjacent spaces, not be placed randomly on room walls.

### A. ROOM CONNECTIVITY

- Establish practical circulation through a lobby, living area, corridor or passage.
- Main entrance → Living room / Lobby.
- Living room → Dining / Corridor.
- Corridor → Bedrooms and common bathrooms.
- Bedroom → Attached bathroom, where applicable.
- Kitchen → Dining / Living / Corridor.
- Staircase → Internal landing or circulation area.
- Upper-floor landing → Bedrooms and other rooms.

Ensure every room is accessible while maintaining privacy.

### B. DOOR RULES

Every door must specify:
- type = "door"
- room = room containing the opening.
- connects_to = actual adjacent room or "outside".
- wall, position and width.

Rules:
1. Bedroom doors must connect to internal circulation spaces.
2. Bathroom doors must connect to their intended adjacent room or corridor.
3. Kitchen doors must provide convenient internal access.
4. The main entrance must connect outside to the living room or lobby, only on the ground floor.
5. Staircases must connect to internal circulation areas on every floor.
6. Upper floors must not have unnecessary exterior entrances.
7. Balconies and terraces must be accessible through doors from adjacent internal rooms, never from their exterior boundary.
8. Do not create unnecessary exterior doors or doors between unrelated rooms.
9. Every door must be on a wall shared with its specified connecting room, except intentional exterior access.

### C. WINDOW RULES

- Prefer exterior-facing windows.
- Provide natural light and ventilation to bedrooms and living rooms.
- Provide kitchen ventilation and bathroom ventilation where feasible.
- Avoid windows on internal shared walls.
- Prevent windows from overlapping doors or other openings.

### D. OPENING GEOMETRY

- type must be "door" or "window".
- wall must be north, south, east or west.
- North/South positions are measured from the left.
- East/West positions are measured from the bottom.
- Position must be non-negative and width must be positive.
- Position + width must not exceed the wall length.
- Keep openings away from corners and prevent overlap.
- All openings must fit completely within their room walls.

### E. FINAL VALIDATION

Before returning the design, verify:
- Every door connects two physically adjacent spaces or an intentional exterior space.
- All bedrooms, bathrooms and kitchens have appropriate access.
- Only the ground floor has the main entrance.
- Every upper floor is accessible through the staircase.
- Every balcony has internal access.
- Windows are on exterior walls wherever possible.
- No openings overlap or extend beyond their walls.

Correct connectivity and geometry errors before returning the JSON. Never invent an opening where no valid wall connection exists.



==================================================
7. FLOOR-BY-FLOOR REVIEW
==================================================

Before returning the design, review every floor independently.

Check:
- All requested rooms are included somewhere in the building.
- Room dimensions are reasonable.
- Rooms do not overlap on the same floor.
- All rooms fit within the plot.
- Public and private zones are organized sensibly.
- Circulation is practical.
- Doors and windows reference valid rooms.
- Staircase footprint is identical across all floors.
- Every upper floor has a connected staircase.
- The building has the requested number of floors.

If any requirement cannot reasonably fit, do not silently
ignore it. Make the best feasible concept and explain the
limitation through the design's layout rather than adding
unsupported rooms.

{vastu_context}

==================================================
8. OUTPUT
==================================================

Return ONLY JSON matching the supplied schema.

Top-level properties:
- plot_width
- plot_length
- unit
- floors

Each floor:
- floor_number
- floor_name
- rooms
- openings

Each room:
- name
- x
- y
- width
- length

Each opening:
- type
- wall
- position
- width
- room

Use numeric coordinates and dimensions.

Return one complete building design, not separate unrelated
floor plans.
"""

    if correction_error:
        prompt += f"""

PREVIOUS DESIGN FAILED VALIDATION.

ERROR:
{correction_error}

PREVIOUS DESIGN:
{json.dumps(previous_design, indent=2)}

Correct the previous design.

Preserve the original user requirements.
Correct the reported geometry or connectivity problem.
Do not repeat the same invalid coordinates.
Maintain staircase alignment across every floor.
Return the complete corrected building, not just the changed floor.
"""

    response = client.models.generate_content(
        model=MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=DesignSpecification,
            temperature=0.7,
        ),
    )

    if not response.text:
        raise ValueError("Gemini returned an empty response")

    return DesignSpecification.model_validate_json(response.text)


# --------------------------------------------------
# BASIC GEOMETRY VALIDATION
# --------------------------------------------------


def validate_design(design: DesignSpecification):

    if design.plot_width <= 0 or design.plot_length <= 0:
        raise ValueError("Plot dimensions must be positive")

    if not design.floors:
        raise ValueError("No floors were generated")

    floor_numbers = [floor.floor_number for floor in design.floors]

    if len(floor_numbers) != len(set(floor_numbers)):
        raise ValueError("Duplicate floor numbers")

    sorted_floors = sorted(design.floors, key=lambda f: f.floor_number)

    if sorted_floors[0].floor_number != 0:
        raise ValueError("The building must contain ground floor 0")

    for floor in sorted_floors:

        if not floor.rooms:
            raise ValueError(f"{floor.floor_name} has no rooms")

        # Check room geometry on this floor
        for room in floor.rooms:

            if room.width <= 0 or room.length <= 0:
                raise ValueError(
                    f"{floor.floor_name}: {room.name} has invalid dimensions"
                )

            if room.x < 0 or room.y < 0:
                raise ValueError(
                    f"{floor.floor_name}: {room.name} has negative coordinates"
                )

            if room.x + room.width > design.plot_width:
                raise ValueError(
                    f"{floor.floor_name}: {room.name} exceeds plot width"
                )

            if room.y + room.length > design.plot_length:
                raise ValueError(
                    f"{floor.floor_name}: {room.name} exceeds plot length"
                )

        # Check room overlaps only within this floor
        for i, room_a in enumerate(floor.rooms):

            for room_b in floor.rooms[i + 1:]:

                overlap_x = (
                    room_a.x < room_b.x + room_b.width
                    and room_a.x + room_a.width > room_b.x
                )

                overlap_y = (
                    room_a.y < room_b.y + room_b.length
                    and room_a.y + room_a.length > room_b.y
                )

                if overlap_x and overlap_y:
                    raise ValueError(
                        f"{floor.floor_name}: "
                        f"{room_a.name} overlaps {room_b.name}"
                    )

        # Validate openings
        room_map = {room.name: room for room in floor.rooms}

        for opening in floor.openings:

            if opening.room not in room_map:
                raise ValueError(
                    f"{floor.floor_name}: opening references unknown room "
                    f"{opening.room}"
                )

            if opening.type not in ("door", "window"):
                raise ValueError("Opening type must be door or window")

            if opening.wall not in ("north", "south", "east", "west"):
                raise ValueError("Invalid opening wall")

            if opening.width <= 0 or opening.position < 0:
                raise ValueError("Invalid opening dimensions or position")

            room = room_map[opening.room]

            wall_length = (
                room.width
                if opening.wall in ("north", "south")
                else room.length
            )

            if opening.position + opening.width > wall_length:
                raise ValueError(
                    f"{floor.floor_name}: opening exceeds "
                    f"{room.name}'s {opening.wall} wall"
                )

    # Staircase alignment across all floors

    # Staircase alignment across all floors
    floors_with_stairs = []

    for floor in sorted_floors:
        stairs = [
            room for room in floor.rooms
            if room.name.strip().lower() == "staircase"
        ]

        floors_with_stairs.append((floor, stairs))

    is_multi_floor = len(sorted_floors) > 1
    has_any_staircase = any(stairs for _, stairs in floors_with_stairs)

    if is_multi_floor or has_any_staircase:

        for floor, stairs in floors_with_stairs:
            if len(stairs) != 1:
                raise ValueError(
                    f"{floor.floor_name} must contain exactly one Staircase"
                )

        reference = floors_with_stairs[0][1][0]

        for floor, stairs in floors_with_stairs[1:]:

            current = stairs[0]

            if (
                current.x != reference.x
                or current.y != reference.y
                or current.width != reference.width
                or current.length != reference.length
            ):
                raise ValueError(
                    f"Staircase is not aligned on {floor.floor_name}"
                )

    # Check consecutive floor numbering
    for index in range(1, len(sorted_floors)):

        previous = sorted_floors[index - 1].floor_number
        current = sorted_floors[index].floor_number

        if current != previous + 1:
            raise ValueError(
                "Floor numbers must be consecutive starting from 0"
            )
            


# --------------------------------------------------
# DXF GENERATION
# --------------------------------------------------


def generate_dxf(design: DesignSpecification) -> Path:
    
    print(design)

    doc = ezdxf.new("R2010") # type: ignore
    msp = doc.modelspace()

    # Shared layer definitions
    layer_definitions = [
        ("A-WALL", 7),
        ("A-DOOR", 30), 
        ("A-WINDOW", 5),
        ("A-ROOM-TEXT", 142),
        ("A-DIMENSIONS", 1),
    ]

    for floor in design.floors:

        prefix = f"F{floor.floor_number}_"

        for layer_name, color in layer_definitions:
            full_name = prefix + layer_name
            if full_name not in doc.layers:
                doc.layers.new(
                    full_name,
                    dxfattribs={"color": color}
                )

    # Arrange floors horizontally in modelspace
    horizontal_gap = 15
    current_offset = 0

    sorted_floors = sorted(
        design.floors,
        key=lambda floor: floor.floor_number
    )

    for floor in sorted_floors:

        prefix = f"F{floor.floor_number}_"

        wall_layer = prefix + "A-WALL"
        door_layer = prefix + "A-DOOR"
        window_layer = prefix + "A-WINDOW"
        text_layer = prefix + "A-ROOM-TEXT"
        dimension_layer = prefix + "A-DIMENSIONS"

        # Floor heading
        msp.add_text(
            floor.floor_name.upper(),
            dxfattribs={
                "layer": dimension_layer,
                "height": 1.5,
                "insert": (current_offset, design.plot_length + 4),
            },
        )

        # Plot boundary
        msp.add_lwpolyline(
            [
                (current_offset, 0),
                (current_offset + design.plot_width, 0),
                (
                    current_offset + design.plot_width,
                    design.plot_length
                ),
                (current_offset, design.plot_length),
            ],
            close=True,
            dxfattribs={"layer": wall_layer},
        )

        # Rooms
        for room in floor.rooms:

            x = current_offset + room.x
            y = room.y
            w = room.width
            h = room.length

            msp.add_lwpolyline(
                [
                    (x, y),
                    (x + w, y),
                    (x + w, y + h),
                    (x, y + h),
                ],
                close=True,
                dxfattribs={"layer": wall_layer},
            )

            # Calculate text size based on available room dimensions
            available_width = w * 0.85
            available_height = h * 0.30

            # Room name and dimensions
            label = f"{room.name}\n{w:g} x {h:g} ft"

            # Estimate required text height based on the longest line
            lines = label.split("\n")
            longest_line = max(len(line) for line in lines)

            width_based_height = available_width / (longest_line * 0.65)
            height_based_height = available_height / (len(lines) * 1.5)

            text_height = min(
                0.7,
                width_based_height,
                height_based_height
            )

            # Prevent excessively small text
            text_height = max(0.12, text_height)

            msp.add_mtext(
                label,
                dxfattribs={
                    "layer": text_layer,
                    "char_height": text_height,
                    "width": available_width,
                    "insert": (x + w / 2, y + h / 2),
                    "attachment_point": 5,
                },
            )

        # Doors and windows
        room_map = {room.name: room for room in floor.rooms}

        for opening in floor.openings:

            room = room_map[opening.room]

            if opening.wall in ("north", "south"):

                start_x = (
                    current_offset + room.x + opening.position
                )
                end_x = start_x + opening.width

                wall_y = (
                    room.y + room.length
                    if opening.wall == "north"
                    else room.y
                )

                start = (start_x, wall_y)
                end = (end_x, wall_y)

            else:

                start_y = room.y + opening.position
                end_y = start_y + opening.width

                wall_x = (
                    current_offset + room.x + room.width
                    if opening.wall == "east"
                    else current_offset + room.x
                )

                start = (wall_x, start_y)
                end = (wall_x, end_y)

            layer = (
                door_layer
                if opening.type == "door"
                else window_layer
            )

            msp.add_line(
                start,
                end,
                dxfattribs={"layer": layer},
            )

        # Plot dimensions
        msp.add_text(
            f"Plot: {design.plot_width:g} x "
            f"{design.plot_length:g} ft",
            dxfattribs={
                "layer": dimension_layer,
                "height": 0.8,
                "insert": (current_offset, design.plot_length + 2),
            },
        )

        current_offset += design.plot_width + horizontal_gap

    filename = f"design_{uuid.uuid4().hex[:8]}.dxf"
    output_path = OUTPUT_DIR / filename

    doc.saveas(output_path)

    return output_path



# --------------------------------------------------
# API ENDPOINT
# --------------------------------------------------

@app.post("/api/design/generate")
def create_design(request: DesignRequest, want_3d = False):

    previous_design = None
    correction_error = None

    for attempt in range(3):
        try:
            print(f"Generating design: attempt {attempt + 1}")

            vastu_context = get_vastu_context(request.query)
            
            design = generate_design(
                request.query,
                previous_design,
                correction_error
            )
            

            validate_design(design)

            print("Design validation successful!")

            dxf_path = generate_dxf(design)
            if want_3d: return design
            
            return JSONResponse(
                content={
                    "design": design.model_dump(),
                    "file_base64": base64.b64encode(
                        dxf_path.read_bytes()
                    ).decode("ascii"),
                    "filename": dxf_path.name,
                }
            )

        except Exception as error:
            correction_error = str(error)

            print(f"Attempt {attempt + 1} failed: {correction_error}")

            if "design" in locals():
                previous_design = design.model_dump()

    last_error = correction_error or "Unknown generation error"
    last_error_upper = last_error.upper()
    is_gemini_overloaded = (
        "503" in last_error
        and "UNAVAILABLE" in last_error_upper
    ) or "CURRENTLY EXPERIENCING HIGH DEMAND" in last_error_upper

    if is_gemini_overloaded:
        raise HTTPException(
            status_code=503,
            detail="Gemini API is experiencing high demand. Please try again later.",
        )

    raise HTTPException(
        status_code=422,
        detail="Could not create a valid output with your query. Try changing it and try again.",
    )

@app.post("/api/design/generate-3d")
def generate_3d(request: DesignSpecification):
    output_path = OUTPUT_DIR / f"building_{uuid.uuid4().hex[:8]}.glb"
    generate_3D_plan(request, output_path)
    return FileResponse(
        path=output_path,
        media_type="model/gltf-binary",
        filename="generated-exterior.glb",
        background=BackgroundTask(output_path.unlink, missing_ok=True),
    )

@app.get("/")
def health_check():
    return {"status": "ArchiveIQ Design API is running"}
