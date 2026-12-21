import json
import re
from functools import lru_cache

import numpy as np # type: ignore
import trimesh # type: ignore
from trimesh.visual.material import PBRMaterial # type: ignore
from trimesh.visual.texture import TextureVisuals # type: ignore

import json
import math
import os

from dotenv import load_dotenv
from google import genai
from google.genai import types

SYSTEM_PROMPT = """You are a senior architect. The input is the INTERIOR floor
plan of a house the user already has. Convert it into building JSON for a 3D
model and design its exterior.

INPUT CONVENTIONS
- Feet. x runs left to right, y runs front to back. Room width is along x,
  length along y.
- "south" is the front, "north" the back, "west" left, "east" right.
- An opening is on that side of its room. "position" is the distance to its
  near edge from the room's west end (north/south) or south end (east/west).

INTERIOR: PRESERVE IT
- Never move, resize, rename, add or remove any indoor room / wall. Keep every given
  opening at the same place and width. Preserve outdoor areas as site surfaces,
  not as enclosed rooms.
- If rooms do not start at (0,0), shift everything so they do.

WALLS
- Build walls from room edges, using each edge as the wall centreline. A shared
  edge becomes ONE wall, never two. Split a line where it changes between
  exterior and interior.
- Exterior walls: thickness 0.75. Interior: 0.5. Height 10. Use material
  "exterior_wall" outside and "wall" inside.
- Terrace parapets: add 5 ft high exterior walls on terrace edges open to the
  exterior. Keep any wall shared with an enclosed room full height (10 ft),
  and do not duplicate that shared wall.
- "start" is the west or south end. Walls are horizontal or vertical.
- Every opening's "position" is measured from its wall's start, NOT from the
  room, and the opening must lie fully inside that wall without overlapping
  another.
- Heights/sills: main_door 8/0, door 7/0, window 4.5/2.5, ventilator 1.5/6.5.
- if there is no space between external wall and boundary then skip the boundary walls just keep the exterior walls

FLOORS
- floor_id "floor_0", "floor_1"... elevation = floor_number * 10.5,
  slab_thickness 0.5. wall_id and opening_id are unique across floors.
- building_footprint is the bounding box of enclosed building rooms; exclude
  outdoor site areas.

EXTERIOR: DESIGN IT
- Make it look like a finished modern house with a balanced front.
- Choose a coherent, distinctive color palette for this design. Let the
  architectural style and context guide the colors; vary palettes across
  designs rather than reusing a fixed palette. Avoid pure white, blue-grey,
  or cool grey for walls, floors, or the roof.
- The ground floor needs one "main_door" on a front exterior wall. Promote an
  existing front door if there is one, otherwise add one into a living area.
- Add windows to exterior walls of habitable rooms that lack them (5-6 ft at
  the front, 4 ft elsewhere) and 2 ft ventilators for bathrooms. Align them,
  repeat widths, keep 1.5 ft from corners.
- Choose a different suitable #RRGGBB color for each material: wall,
  exterior_wall, trim, door, glass, concrete, floor, roof, garden, pool, and
  courtyard. The garden, pool, and courtyard colors should clearly suit their
  surface types and differ from the building materials.
- Spaces marked as outdoor (including gardens, swimming pools, courtyards,
  patios, balconies, and terraces) are site areas, not enclosed rooms. Preserve
  their given positions and dimensions and do not count them as interior
  rooms. Do not add full-height enclosing walls around open-to-sky areas;
  terraces get only the 5 ft parapets described above on their exposed edges.
  They receive a distinct surface finish: garden/landscape, water, or outdoor
  paving as appropriate.
- roof: elevation = number of floors * 10.5, overhang 1, material "roof".
- boundary_walls: height 5, thickness 0.5. The gate lines up with the main door;
  gate.position is measured from the plot's left edge, assuming the house is
  centred on the plot: (plot width - footprint width) / 2 + door x - 0.25.
  gate.width = door width + 0.5.

Return only JSON matching the schema."""


class GeminiHighDemandError(RuntimeError):
    """Gemini could not serve the request because demand is temporarily high."""


class BuildingGenerationError(RuntimeError):
    """Gemini designs failed validation after its correction attempts."""

    def __init__(self, message, design=None):
        super().__init__(message)
        self.design = design


def is_gemini_high_demand(error):
    message = str(error).lower()
    status = getattr(error, "status_code", None) or getattr(error, "code", None)
    return (
        "high demand" in message
        or "overloaded" in message
        or "capacity is currently" in message
        or (str(status) in {"429", "503"} and "resource_exhausted" in message)
    )


def obj(**props):
    return {"type": "object", "properties": props, "required": list(props)}


def arr(items):
    return {"type": "array", "items": items}


def enum(*values):
    return {"type": "string", "enum": list(values)}


N, S = {"type": "number"}, {"type": "string"}
POINT = obj(x=N, y=N)
SIZE = obj(width=N, length=N)
COLOR = obj(color=S)

SCHEMA = obj(
    building=obj(plot=SIZE, building_footprint=SIZE),
    floors=arr(obj(floor_id=S, elevation=N, slab_thickness=N)),
    walls=arr(obj(wall_id=S, floor_id=S, start=POINT, end=POINT, thickness=N,
                  height=N, type=enum("exterior", "interior"),
                  material=enum("wall", "exterior_wall"))),
    openings=arr(obj(opening_id=S, wall_id=S,
                     type=enum("main_door", "door", "window", "ventilator"),
                     position=N, width=N, height=N, sill_height=N)),
    exterior=obj(
        roof=obj(elevation=N, overhang=N, material=enum("roof")),
        boundary_walls=obj(enabled={"type": "boolean"}, height=N, thickness=N,
                           gate=obj(position=N, width=N))),
    materials=obj(wall=COLOR, exterior_wall=COLOR, trim=COLOR, door=COLOR,
                  glass=COLOR, concrete=COLOR, floor=COLOR, roof=COLOR,
                  garden=COLOR, pool=COLOR, courtyard=COLOR),
)


def get_building_json(floor_plan, attempts=3, feedback=None):
    """floor_plan (dict) -> building JSON (dict) for the 3D model script."""
    load_dotenv()
    client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    request = json.dumps(floor_plan.model_dump())
    contents = request
    if feedback:
        contents = (
            f"{request}\nThe previous generated design could not be converted "
            f"into a 3D model. Previous design:\n{feedback['design']}\n"
            f"3D generation error: {feedback['error']!r}\n"
            "Correct the design so it can be converted into a valid 3D model. "
            "Return the complete corrected JSON."
        )
    last_error = None
    last_design = None

    for attempt in range(attempts):
        try:
            print(f"Generating design: attempt {attempt + 1}")
            response = client.models.generate_content(
                model="gemini-3.5-flash-lite",
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_PROMPT,
                    response_mime_type="application/json",
                    response_json_schema=SCHEMA,
                ),
            )
        except Exception as error:
            last_error = error
            print(f"Attempt {attempt + 1} failed: {error}")
            continue

        response_text = response.text
        last_design = response_text
        try:
            building = json.loads(response_text) # type: ignore
            floor_ids = {f["floor_id"] for f in building["floors"]}
            walls = {w["wall_id"]: w for w in building["walls"]}
            if any(w["floor_id"] not in floor_ids for w in walls.values()):
                raise ValueError("A wall refers to an unknown floor_id")
            for o in building["openings"]:
                w = walls[o["wall_id"]]
                length = math.dist((w["start"]["x"], w["start"]["y"]),
                                   (w["end"]["x"], w["end"]["y"]))
                if (o["position"] < 0
                        or o["position"] + o["width"] > length + 0.01
                        or o["sill_height"] + o["height"] > w["height"]):
                    raise ValueError(f"{o['opening_id']} does not fit its wall")
            for name, material in building["materials"].items():
                color = material.get("color", "")
                if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                    raise ValueError(
                        f"Material {name} must have a #RRGGBB color"
                    )
            return building
        except (ValueError, KeyError, TypeError) as error:
            last_error = error
            contents = (f"{request}\nPrevious answer:\n{response_text}\n"
                        f"It failed with: {error!r}. Return a corrected one.")

    if last_error is not None and is_gemini_high_demand(last_error):
        raise GeminiHighDemandError(
            "Gemini is experiencing high demand right now. Please try again shortly."
        ) from last_error

    raise BuildingGenerationError(
        f"No valid building JSON after {attempts} attempts: {last_error!r}",
        design=last_design,
    ) from last_error


def get_color(building, material_name):
    material = building.get("materials", {}).get(material_name, {})
    color = material.get("color", "#B0B0B0").lstrip("#")
    rgb = [int(color[i:i + 2], 16) for i in (0, 2, 4)]
    return np.array(rgb + [255], dtype=np.uint8)


OUTDOOR_SURFACE_KEYWORDS = {
    "garden": ("garden", "lawn", "landscape", "planting", "green space"),
    "pool": ("pool", "swimming"),
    "courtyard": ("courtyard", "court yard", "patio", "terrace", "balcony"),
}


def get_outdoor_areas(floor_plan):
    """Return outdoor plan spaces as surface features, not interior rooms."""
    data = (floor_plan.model_dump() if hasattr(floor_plan, "model_dump")
            else floor_plan)
    features = []
    for floor_index, floor in enumerate(data.get("floors", [])):
        for room in floor.get("rooms", []):
            label = f"{room.get('name', '')} {room.get('room_type', '')}".lower()
            zone = str(room.get("zone", "")).lower()
            surface_type = next(
                (kind for kind, words in OUTDOOR_SURFACE_KEYWORDS.items()
                 if any(re.search(rf"\b{re.escape(word)}\b", label)
                        for word in words)),
                None,
            )
            if zone != "outdoor" and surface_type is None:
                continue
            if surface_type is None:
                surface_type = "courtyard"
            features.append({
                "id": room.get("id", room.get("name", "outdoor_area")),
                "type": surface_type,
                "x": room["x"],
                "y": room["y"],
                "width": room["width"],
                "length": room["length"],
                "floor_index": floor_index,
                "is_covered": room.get("is_covered", False),
            })
    return features


@lru_cache(maxsize=256)
def get_pbr_material(red, green, blue, alpha, roughness=0.85, metallic=0.0):
    rgba = np.array([red, green, blue, alpha], dtype=np.uint8)
    return PBRMaterial(
        name=(f"color_{red:02x}{green:02x}{blue:02x}{alpha:02x}_"
              f"r{roughness:.2f}_m{metallic:.2f}"),
        baseColorFactor=rgba,
        metallicFactor=metallic,
        roughnessFactor=roughness,
    )


def add_box(scene, name, dimensions, position, color, angle=0):
    """Add a box. position is its center, angle is around Z in radians."""
    mesh = trimesh.creation.box(extents=dimensions)
    transform = trimesh.transformations.rotation_matrix(angle, [0, 0, 1])
    transform[:3, 3] = position
    mesh.apply_transform(transform)
    mesh.visual = TextureVisuals(
        material=get_pbr_material(*(int(channel) for channel in color))
    )
    scene.add_geometry(mesh, node_name=name, geom_name=name)


def add_floor(scene, floor, building):
    footprint = building["building"]["building_footprint"]
    width, length = footprint["width"], footprint["length"]
    thickness = floor["slab_thickness"]

    add_box(
        scene,
        f"{floor['floor_id']}_slab",
        [width, length, thickness],
        [width / 2, length / 2, floor["elevation"] - thickness / 2],
        get_color(building, "floor"),
    )


def add_outdoor_areas(scene, areas, building, floors):
    """Render open areas with their own outdoor surface material."""
    material_by_type = {
        "garden": "garden",
        "pool": "pool",
        "courtyard": "courtyard",
    }
    roughness_by_type = {"garden": 1.0, "pool": 0.2, "courtyard": 0.8}
    for area in areas:
        material_name = material_by_type[area["type"]]
        color = get_color(building, material_name)
        rgba = [int(channel) for channel in color]
        material = get_pbr_material(
            *rgba,
            roughness=roughness_by_type[area["type"]],
            metallic=0.12 if area["type"] == "pool" else 0.0,
        )
        elevation = floors.get(f"floor_{area['floor_index']}", {}).get(
            "elevation", area["floor_index"] * 10.5
        )
        mesh = trimesh.creation.box(
            extents=[area["width"], area["length"], 0.04]
        )
        mesh.apply_translation([
            area["x"] + area["width"] / 2,
            area["y"] + area["length"] / 2,
            elevation + 0.015,
        ])
        mesh.visual = TextureVisuals(material=material)
        name = f"outdoor_{area['type']}_{area['id']}"
        scene.add_geometry(mesh, node_name=name, geom_name=name)


def add_wall(scene, wall, openings, floor, building):
    """Build a wall as rectangular pieces around its openings."""
    start, end = wall["start"], wall["end"]
    dx, dy = end["x"] - start["x"], end["y"] - start["y"]
    wall_length = np.hypot(dx, dy)

    if wall_length == 0:
        raise ValueError(f"Wall {wall['wall_id']} has zero length")

    angle = np.arctan2(dy, dx)
    wall_height = wall["height"]
    default_material = (
        "exterior_wall" if wall.get("type") == "exterior" else "wall"
    )
    color = get_color(building, wall.get("material", default_material))
    wall_openings = [o for o in openings if o["wall_id"] == wall["wall_id"]]

    points = {0.0, float(wall_length)}

    for opening in wall_openings:
        left = opening["position"]
        right = left + opening["width"]
        bottom = opening.get("sill_height", 0)
        top = bottom + opening["height"]

        if left < 0 or right > wall_length or bottom < 0 or top > wall_height:
            raise ValueError(
                f"Opening {opening['opening_id']} does not fit in "
                f"wall {wall['wall_id']}"
            )

        points.update([left, right])

    points = sorted(points)
    count = 0

    def add_piece(x1, x2, bottom, top):
        nonlocal count
        if x2 - x1 < 1e-6 or top - bottom < 1e-6:
            return
        middle = (x1 + x2) / 2
        add_box(
            scene,
            f"{wall['wall_id']}_{count}",
            [x2 - x1, wall["thickness"], top - bottom],
            [
                start["x"] + dx / wall_length * middle,
                start["y"] + dy / wall_length * middle,
                floor["elevation"] + (bottom + top) / 2,
            ],
            color,
            angle,
        )
        count += 1

    for x1, x2 in zip(points, points[1:]):
        middle = (x1 + x2) / 2
        blocked = sorted(
            (o.get("sill_height", 0), o.get("sill_height", 0) + o["height"])
            for o in wall_openings
            if o["position"] <= middle <= o["position"] + o["width"]
        )

        height = 0
        for bottom, top in blocked:
            add_piece(x1, x2, height, bottom)
            height = max(height, top)

        add_piece(x1, x2, height, wall_height)


def add_roof(scene, building):
    roof = building.get("exterior", {}).get("roof")

    if not roof:
        return

    footprint = building["building"]["building_footprint"]
    overhang = roof.get("overhang", 0)
    thickness = roof.get("thickness", 0.5)

    add_box(
        scene,
        "roof",
        [footprint["width"] + 2 * overhang,
         footprint["length"] + 2 * overhang,
         thickness],
        [footprint["width"] / 2,
         footprint["length"] / 2,
         roof["elevation"] - thickness / 2],
        get_color(building, roof.get("material", "roof")),
    )


def center_on_plot(scene, building):
    plot = building["building"]["plot"]
    footprint = building["building"]["building_footprint"]
    offset = [
        (plot["width"] - footprint["width"]) / 2,
        (plot["length"] - footprint["length"]) / 2,
        0,
    ]
    for mesh in scene.geometry.values():
        mesh.apply_translation(offset)


def add_boundary_walls(scene, building):
    boundary = building.get("exterior", {}).get("boundary_walls", {})

    if not boundary.get("enabled", False):
        return

    plot = building["building"]["plot"]
    width, length = plot["width"], plot["length"]
    height, t = boundary["height"], boundary["thickness"]

    # Gate in the front (y = 0) wall, measured from x = 0.
    gate = boundary.get("gate", {"position": 5.5, "width": 4})
    left = gate["position"]
    right = left + gate["width"]

    if left < 0 or right > width:
        raise ValueError("Gate does not fit in the boundary wall")

    segments = [
        ("north", width, t, width / 2, length - t / 2),
        ("south_left", left, t, left / 2, t / 2),
        ("south_right", width - right, t, (width + right) / 2, t / 2),
        ("east", t, length - 2 * t, width - t / 2, length / 2),
        ("west", t, length - 2 * t, t / 2, length / 2),
    ]

    for name, size_x, size_y, x, y in segments:
        if size_x > 0 and size_y > 0:
            add_box(
                scene,
                f"boundary_{name}",
                [size_x, size_y, height],
                [x, y, height / 2],
                get_color(building, "concrete"),
            )

#! ROOF TRUE / FALSE

def generate_3d_model(plan, output="building.glb",
                      show_roof=False):
    building = plan
    scene = trimesh.Scene()
    floors = {floor["floor_id"]: floor for floor in building["floors"]}
    walls = building.get("walls", [])
    openings = building.get("openings", [])

    wall_ids = {wall["wall_id"] for wall in walls}
    for opening in openings:
        if opening["wall_id"] not in wall_ids:
            raise ValueError(
                f"Opening {opening['opening_id']} refers to unknown wall "
                f"{opening['wall_id']}"
            )

    for floor in floors.values():
        add_floor(scene, floor, building)

    source = (building.get("_outdoor_areas", []))
    add_outdoor_areas(
        scene,
        source,
        building,
        floors,
    )

    for wall in walls:
        floor = floors.get(wall["floor_id"])
        if floor is None:
            raise ValueError(
                f"Unknown floor {wall['floor_id']} for wall {wall['wall_id']}"
            )
        add_wall(scene, wall, openings, floor, building)

    if show_roof:
        add_roof(scene, building)

    # Move the house before adding the plot walls, which stay in place.
    center_on_plot(scene, building)
    add_boundary_walls(scene, building)

    # Z-up feet -> Y-up meters (glTF convention)
    transform = trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0])
    transform[:3, :3] *= 0.3048
    scene.apply_transform(transform)

    scene.export(str(output), file_type="glb")
    print(f"3D model generated: {output}")


def generate_3D_plan(floor_plan, output="building.glb"):
    feedback = None
    attempts = 3
    for attempt in range(attempts):
        plan = None
        try:
            plan = get_building_json(floor_plan, feedback=feedback)
            plan["_outdoor_areas"] = get_outdoor_areas(floor_plan)
            generate_3d_model(plan, output=output)
            return
        except GeminiHighDemandError:
            raise
        except Exception as error:
            print(str(error))
            if attempt == attempts - 1:
                raise RuntimeError(
                    f"Could not generate a valid 3D design after {attempts} "
                    f"repair attempts: "
                    f"{error!r}"
                ) from error
            failed_design = (
                error.design
                if isinstance(error, BuildingGenerationError)
                else json.dumps(plan) if plan is not None else "No JSON was returned"
            )
            feedback = {
                "design": failed_design or "No JSON was returned",
                "error": str(error),
            }

