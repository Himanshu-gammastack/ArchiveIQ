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

GEOMETRY: PRESERVE IT
- The submitted floor plan is authoritative. Do not redraw or return its rooms,
  walls, or openings; the renderer builds them directly from the input.
- Design only the facade style, roof, and material palette requested below.

EXTERIOR: DESIGN IT
- Make it look like a finished modern house with a balanced front.
- Choose a coherent, distinctive color palette for this design. Let the
  architectural style and context guide the colors; vary palettes across
  designs rather than reusing a fixed palette. Avoid pure white, blue-grey,
  or cool grey for walls, floors, or the roof.
- Select one facade style in the "facade" object. Make the front elevation
  read as a deliberately composed, finished residence, not a plain box:
  use a strong entry, layered depth, and a restrained combination of vertical
  and horizontal accents. The renderer adds style-specific geometry, so keep
  the room layout and openings as the source of truth.
- Choose styles based on the house proportions and vary them between designs:
  modern_tropical (deep shades and vertical fins), warm_contemporary (warm
  cladding and a framed entry), minimalist (crisp planes and a restrained
  canopy), or urban_geometric (asymmetric bands and vertical accents).
- Keep all existing doors and windows exactly where the floor plan places them.
- Use the existing ground-floor entrance as the visual focus of the facade.
- Choose a different suitable #RRGGBB color for each material: wall,
  exterior_wall, trim, door, glass, concrete, floor, roof, garden, pool, and
  courtyard. The garden, pool, and courtyard colors should clearly suit their
  surface types and differ from the building materials.
- Spaces marked as outdoor (including gardens, swimming pools, courtyards,
  patios, balconies, and terraces) are site areas, not enclosed rooms. Preserve
  their given positions and dimensions and do not count them as interior
  rooms. Do not add full-height enclosing walls around open-to-sky areas;
  exposed outdoor edges on the ground floor and terraces get 5 ft half-walls.
  Do not extend these walls to plot or setback boundaries.
  They receive a distinct surface finish: garden/landscape, water, or outdoor
  paving as appropriate.
- roof: elevation = number of floors * 10.5, overhang 1, material "roof".

Return only the facade style, roof specification, and material palette in JSON
matching the schema. Do not include room, wall, or opening geometry."""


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


def enum(*values):
    return {"type": "string", "enum": list(values)}


def floor_plan_data(floor_plan):
    if hasattr(floor_plan, "model_dump"):
        return floor_plan.model_dump()
    if isinstance(floor_plan, dict):
        return floor_plan
    raise TypeError("The floor plan must be a model or dictionary")


N, S = {"type": "number"}, {"type": "string"}
COLOR = obj(color=S)
FACADE_STYLES = (
    "modern_tropical",
    "warm_contemporary",
    "minimalist",
    "urban_geometric",
)

SCHEMA = obj(
    facade=obj(style=enum(*FACADE_STYLES)),
    exterior=obj(
        roof=obj(elevation=N, overhang=N, material=enum("roof")),
    ),
    materials=obj(wall=COLOR, exterior_wall=COLOR, trim=COLOR, door=COLOR,
                  glass=COLOR, concrete=COLOR, floor=COLOR, roof=COLOR,
                  garden=COLOR, pool=COLOR, courtyard=COLOR),
)


def get_building_json(floor_plan, attempts=3, feedback=None):
    """Generate facade, roof, and material metadata for the floor plan."""
    load_dotenv()
    client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    request = json.dumps(floor_plan_data(floor_plan))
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
            facade = building.get("facade")
            if (
                not isinstance(facade, dict)
                or facade.get("style") not in FACADE_STYLES
            ):
                raise ValueError("The facade must use a supported design style")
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


def get_outdoor_surface_type(room):
    label = f"{room.get('name', '')} {room.get('room_type', '')}".lower()
    return next(
        (kind for kind, words in OUTDOOR_SURFACE_KEYWORDS.items()
         if any(re.search(rf"\b{re.escape(word)}\b", label)
                for word in words)),
        None,
    )


def is_outdoor_room(room):
    return (
        str(room.get("zone", "")).lower() == "outdoor"
        or get_outdoor_surface_type(room) is not None
    )


def get_outdoor_areas(floor_plan):
    """Return outdoor plan spaces as surface features, not interior rooms."""
    data = floor_plan_data(floor_plan)
    features = []
    for floor_index, floor in enumerate(data.get("floors", [])):
        floor_index = int(floor.get("floor_number", floor_index))
        for room in floor.get("rooms", []):
            label = f"{room.get('name', '')} {room.get('room_type', '')}".lower()
            zone = str(room.get("zone", "")).lower()
            surface_type = get_outdoor_surface_type(room)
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
                "is_balcony": bool(
                    re.search(r"\bbalcony\b", label)
                ),
                "is_terrace": bool(
                    re.search(r"\bterrace\b", label)
                ),
            })
    return features


def build_room_edge_walls(rooms, floor_id, wall_height, wall_settings):
    """Create one wall per room-edge segment, including shared partitions."""
    edge_groups = {}
    for room_index, room in enumerate(rooms):
        outdoor = is_outdoor_room(room)
        ground_outdoor = floor_id == "floor_0" and outdoor
        is_terrace = bool(
            re.search(
                r"\bterrace\b",
                f"{room.get('name', '')} {room.get('room_type', '')}".lower(),
            )
        )
        if outdoor and not is_terrace and not ground_outdoor:
            continue

        room_id = str(room.get("id") or room.get("name") or room_index)
        x0, y0 = float(room["x"]), float(room["y"])
        x1 = x0 + float(room["width"])
        y1 = y0 + float(room["length"])
        edge_type = (
            "terrace" if is_terrace
            else "outdoor" if ground_outdoor
            else "room"
        )
        edges = (
            ("horizontal", y0, x0, x1),
            ("horizontal", y1, x0, x1),
            ("vertical", x0, y0, y1),
            ("vertical", x1, y0, y1),
        )
        for orientation, coordinate, start, end in edges:
            key = (orientation, round(coordinate, 4))
            edge_groups.setdefault(key, []).append(
                (start, end, room_id, edge_type)
            )

    exterior_thickness = wall_settings.get("external_wall_thickness", 0.75)
    interior_thickness = wall_settings.get("internal_wall_thickness", 0.5)
    walls = []
    for (orientation, coordinate), edges in sorted(edge_groups.items()):
        endpoints = sorted({
            point for start, end, _, _ in edges for point in (start, end)
        })
        segments = []
        for start, end in zip(endpoints, endpoints[1:]):
            midpoint = (start + end) / 2
            active = [
                edge for edge in edges
                if edge[0] <= midpoint < edge[1]
            ]
            room_ids = {
                edge[2] for edge in active if edge[3] == "room"
            }
            has_half_wall = any(
                edge[3] in ("terrace", "outdoor") for edge in active
            )
            if room_ids:
                wall_type = "interior" if len(room_ids) > 1 else "exterior"
            elif has_half_wall:
                wall_type = "parapet"
            else:
                continue

            if segments and segments[-1][2] == wall_type and abs(
                segments[-1][1] - start
            ) < 1e-5:
                segments[-1] = (segments[-1][0], end, wall_type)
            else:
                segments.append((start, end, wall_type))

        for start, end, wall_type in segments:
            if orientation == "horizontal":
                wall_start = {"x": start, "y": coordinate}
                wall_end = {"x": end, "y": coordinate}
            else:
                wall_start = {"x": coordinate, "y": start}
                wall_end = {"x": coordinate, "y": end}
            exterior = wall_type in ("exterior", "parapet")
            walls.append({
                "wall_id": f"{floor_id}_wall_{len(walls)}",
                "floor_id": floor_id,
                "start": wall_start,
                "end": wall_end,
                "thickness": (
                    exterior_thickness if exterior else interior_thickness
                ),
                "height": 5.0 if wall_type == "parapet" else wall_height,
                "type": "exterior" if exterior else "interior",
                "material": "exterior_wall" if exterior else "wall",
                "is_half_wall": wall_type == "parapet",
            })
    return walls


def uncovered_wall_segments(wall, existing_walls):
    """Return candidate wall spans not already covered by source walls."""
    start, end = wall["start"], wall["end"]
    horizontal = abs(end["y"] - start["y"]) < 1e-5
    coordinate = start["y"] if horizontal else start["x"]
    axis = "x" if horizontal else "y"
    candidate_start, candidate_end = sorted((start[axis], end[axis]))
    covered = []

    for existing in existing_walls:
        existing_start, existing_end = existing["start"], existing["end"]
        existing_horizontal = (
            abs(existing_end["y"] - existing_start["y"]) < 1e-5
        )
        if horizontal != existing_horizontal:
            continue
        existing_coordinate = (
            existing_start["y"] if horizontal else existing_start["x"]
        )
        tolerance = max(0.05, float(existing.get("thickness", 0)) / 2 + 0.05)
        if abs(existing_coordinate - coordinate) > tolerance:
            continue

        interval = sorted((existing_start[axis], existing_end[axis]))
        left = max(candidate_start, interval[0])
        right = min(candidate_end, interval[1])
        if right > left:
            covered.append((left, right))

    spans = []
    cursor = candidate_start
    for left, right in sorted(covered):
        if left > cursor:
            spans.append((cursor, left))
        cursor = max(cursor, right)
    if cursor < candidate_end:
        spans.append((cursor, candidate_end))

    result = []
    for span_index, (left, right) in enumerate(spans):
        segment = dict(wall)
        segment["wall_id"] = f"{wall['wall_id']}_uncovered_{span_index}"
        segment["start"] = dict(start)
        segment["end"] = dict(end)
        segment["start"][axis] = left
        segment["end"][axis] = right
        result.append(segment)
    return result


def resolve_opening_wall(opening, rooms, walls, origin):
    wall_id = opening.get("wall_id")
    if wall_id is not None:
        wall_id = str(wall_id)
        if not any(wall["wall_id"] == wall_id for wall in walls):
            raise ValueError(
                f"Opening {opening.get('id', '')} references unknown wall "
                f"{wall_id}"
            )
        return wall_id, float(opening["position"]), None

    room_ref = opening.get("room_id", opening.get("room"))
    room_lookup = {}
    for room in rooms:
        if room.get("id") is not None:
            room_lookup[str(room["id"])] = room
        if room.get("name") is not None:
            room_lookup[str(room["name"])] = room
    room = room_lookup.get(str(room_ref))
    if room is None:
        raise ValueError(
            f"Opening references unknown room {room_ref!r}"
        )

    side = str(opening.get("wall", "")).lower()
    room_x = float(room["x"]) - origin[0]
    room_y = float(room["y"]) - origin[1]
    room_width = float(room["width"])
    room_length = float(room["length"])
    position = float(opening["position"])
    width = float(opening["width"])
    if side in ("north", "south"):
        coordinate = room_y + (room_length if side == "north" else 0)
        opening_start = room_x + position
        opening_end = opening_start + width
        horizontal = True
    elif side in ("east", "west"):
        coordinate = room_x + (room_width if side == "east" else 0)
        opening_start = room_y + position
        opening_end = opening_start + width
        horizontal = False
    else:
        raise ValueError(f"Opening has invalid wall side {side!r}")

    for wall in walls:
        start, end = wall["start"], wall["end"]
        is_horizontal = abs(end["y"] - start["y"]) < 1e-5
        if is_horizontal != horizontal:
            continue
        wall_coordinate = start["y"] if horizontal else start["x"]
        wall_start = min(
            start["x"] if horizontal else start["y"],
            end["x"] if horizontal else end["y"],
        )
        wall_end = max(
            start["x"] if horizontal else start["y"],
            end["x"] if horizontal else end["y"],
        )
        if (
            abs(wall_coordinate - coordinate) < 0.05
            and wall_start - 1e-5 <= opening_start
            and opening_end <= wall_end + 1e-5
        ):
            return wall["wall_id"], opening_start - wall_start, room

    raise ValueError(
        f"Opening in room {room_ref!r} does not align with a generated wall"
    )


def build_floor_plan_geometry(floor_plan):
    """Create renderer geometry from the authoritative floor-plan input."""
    data = floor_plan_data(floor_plan)
    source_floors = sorted(
        data.get("floors", []),
        key=lambda floor: int(floor.get("floor_number", 0)),
    )
    if not source_floors:
        raise ValueError("The floor plan must contain at least one floor")

    indoor_rooms = [
        room
        for floor in source_floors
        for room in floor.get("rooms", [])
        if not is_outdoor_room(room)
    ]
    if not indoor_rooms:
        raise ValueError("The floor plan must contain at least one indoor room")

    origin_x = min(float(room["x"]) for room in indoor_rooms)
    origin_y = min(float(room["y"]) for room in indoor_rooms)
    footprint_width = max(
        float(room["x"]) + float(room["width"]) for room in indoor_rooms
    ) - origin_x
    footprint_length = max(
        float(room["y"]) + float(room["length"]) for room in indoor_rooms
    ) - origin_y
    plot_width = float(data.get("plot_width") or footprint_width)
    plot_length = float(data.get("plot_length") or footprint_length)
    if plot_width <= 0 or plot_length <= 0:
        raise ValueError("Plot dimensions must be positive")

    wall_settings = data.get("wall_settings") or {}
    floors, walls, floor_rooms = [], [], {}
    elevation = 0.0
    for floor_index, source_floor in enumerate(source_floors):
        floor_number = int(source_floor.get("floor_number", floor_index))
        floor_id = f"floor_{floor_number}"
        floor_rooms[floor_id] = source_floor.get("rooms", [])
        floor_height = float(
            source_floor.get("floor_to_floor_height") or 10.5
        )
        slab_thickness = float(source_floor.get("slab_thickness") or 0.5)
        wall_height = float(
            source_floor.get("wall_height")
            or max(0.1, floor_height - slab_thickness)
        )
        floors.append({
            "floor_id": floor_id,
            "elevation": elevation,
            "slab_thickness": slab_thickness,
        })

        source_walls = source_floor.get("walls") or []
        if source_walls:
            floor_source_walls = []
            for wall_index, source_wall in enumerate(source_walls):
                wall_type = str(
                    source_wall.get("wall_type", source_wall.get("type", "interior"))
                ).lower()
                start = source_wall.get("start", {})
                end = source_wall.get("end", {})
                start_x = float(source_wall.get("start_x", start.get("x")))
                start_y = float(source_wall.get("start_y", start.get("y")))
                end_x = float(source_wall.get("end_x", end.get("x")))
                end_y = float(source_wall.get("end_y", end.get("y")))
                exterior = wall_type in ("exterior", "parapet")
                normalized_wall = {
                    "wall_id": str(
                        source_wall.get("id")
                        or source_wall.get("wall_id")
                        or f"{floor_id}_wall_{wall_index}"
                    ),
                    "floor_id": floor_id,
                    "start": {
                        "x": start_x - origin_x,
                        "y": start_y - origin_y,
                    },
                    "end": {
                        "x": end_x - origin_x,
                        "y": end_y - origin_y,
                    },
                    "thickness": float(
                        source_wall.get(
                            "thickness",
                            wall_settings.get(
                                "external_wall_thickness"
                                if exterior else "internal_wall_thickness",
                                0.75 if exterior else 0.5,
                            ),
                        )
                    ),
                    "height": float(
                        source_wall.get(
                            "height",
                            5.0 if wall_type == "parapet" else wall_height,
                        )
                    ),
                    "type": "exterior" if exterior else "interior",
                    "material": (
                        "exterior_wall" if exterior else "wall"
                    ),
                    "is_half_wall": wall_type == "parapet",
                }
                floor_source_walls.append(normalized_wall)
                walls.append(normalized_wall)

            if floor_id == "floor_0":
                outdoor_edges = build_room_edge_walls(
                    source_floor.get("rooms", []),
                    floor_id,
                    wall_height,
                    wall_settings,
                )
                for candidate in outdoor_edges:
                    if candidate["height"] != 5.0:
                        continue
                    candidate["start"]["x"] -= origin_x
                    candidate["start"]["y"] -= origin_y
                    candidate["end"]["x"] -= origin_x
                    candidate["end"]["y"] -= origin_y
                    walls.extend(
                        uncovered_wall_segments(candidate, floor_source_walls)
                    )
        else:
            derived = build_room_edge_walls(
                source_floor.get("rooms", []),
                floor_id,
                wall_height,
                wall_settings,
            )
            for wall in derived:
                wall["start"]["x"] -= origin_x
                wall["start"]["y"] -= origin_y
                wall["end"]["x"] -= origin_x
                wall["end"]["y"] -= origin_y
            walls.extend(derived)

        elevation += floor_height

    openings = []
    for floor_index, source_floor in enumerate(source_floors):
        floor_number = int(source_floor.get("floor_number", floor_index))
        floor_id = f"floor_{floor_number}"
        floor_walls = [
            wall for wall in walls if wall["floor_id"] == floor_id
        ]
        room_lookup = {}
        for room in source_floor.get("rooms", []):
            if room.get("id") is not None:
                room_lookup[str(room["id"])] = room
            if room.get("name") is not None:
                room_lookup[str(room["name"])] = room

        floor_openings = []
        for opening_index, source_opening in enumerate(
            source_floor.get("openings", [])
        ):
            wall_id, position, matched_room = resolve_opening_wall(
                source_opening,
                source_floor.get("rooms", []),
                floor_walls,
                (origin_x, origin_y),
            )
            room_ref = source_opening.get(
                "room_id", source_opening.get("room")
            )
            room = matched_room or room_lookup.get(str(room_ref))
            label = "" if room is None else str(
                room.get("name", room.get("room_type", ""))
            ).lower()
            source_type = str(source_opening.get("type", "")).lower()
            if source_type not in ("door", "window"):
                raise ValueError(
                    f"Opening has unsupported type {source_type!r}"
                )
            is_ventilator = (
                source_type == "window" and "bath" in label
            )
            sill = source_opening.get(
                "sill_height", source_opening.get("sill")
            )
            default_height = (
                1.5 if is_ventilator
                else 4.0 if source_type == "window"
                else 7.0
            )
            floor_openings.append({
                "opening_id": str(
                    source_opening.get("id")
                    or source_opening.get("opening_id")
                    or f"{floor_id}_opening_{opening_index}"
                ),
                "floor_id": floor_id,
                "wall_id": wall_id,
                "type": "ventilator" if is_ventilator else source_type,
                "position": position,
                "width": float(source_opening["width"]),
                "height": float(
                    source_opening.get("height") or default_height
                ),
                "sill_height": float(
                    sill if sill is not None
                    else 6.5 if is_ventilator
                    else 2.5 if source_type == "window"
                    else 0
                ),
                "_source_type": source_type,
                "_source_height": source_opening.get("height"),
                "_connects_to": source_opening.get("connects_to"),
            })

        if floor_number == 0:
            front_walls = [
                wall for wall in floor_walls
                if wall["type"] == "exterior"
                and not wall.get("is_half_wall")
                and abs(wall["start"]["y"] - wall["end"]["y"]) < 1e-5
            ]
            if front_walls:
                front_y = min(wall["start"]["y"] for wall in front_walls)
                front_wall_ids = {
                    wall["wall_id"] for wall in front_walls
                    if abs(wall["start"]["y"] - front_y) < 1e-5
                }
                entrance_candidates = [
                    opening for opening in floor_openings
                    if opening["_source_type"] == "door"
                    and opening["wall_id"] in front_wall_ids
                ]
                entrance = next(
                    (
                        opening for opening in entrance_candidates
                        if opening["_connects_to"] == "outside"
                    ),
                    entrance_candidates[0] if entrance_candidates else None,
                )
                if entrance is not None:
                    entrance["type"] = "main_door"
                    if entrance["_source_height"] is None:
                        entrance["height"] = 8.0

        for opening in floor_openings:
            opening.pop("_source_type")
            opening.pop("_source_height")
            opening.pop("_connects_to")
            openings.append(opening)

    return {
        "geometry": {
            "building": {
                "building_footprint": {
                    "width": footprint_width,
                    "length": footprint_length,
                },
                "plot_width": plot_width,
                "plot_length": plot_length,
                "plot": {
                    "width": plot_width,
                    "length": plot_length,
                },
            },
            "floors": floors,
            "walls": walls,
            "openings": openings,
        },
        "origin": (origin_x, origin_y),
        "source_floors": source_floors,
        "floor_rooms": floor_rooms,
    }


@lru_cache(maxsize=256)
def get_pbr_material(red, green, blue, alpha, roughness=0.85, metallic=0.0):
    rgba = np.array([red, green, blue, alpha], dtype=np.uint8)
    return PBRMaterial(
        name=(f"color_{red:02x}{green:02x}{blue:02x}{alpha:02x}_"
              f"r{roughness:.2f}_m{metallic:.2f}"),
        baseColorFactor=rgba,
        metallicFactor=metallic,
        roughnessFactor=roughness,
        alphaMode="BLEND" if alpha < 255 else "OPAQUE",
        doubleSided=True,
    )


def add_box(scene, name, dimensions, position, color, angle: float = 0.0):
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

        if area.get("is_balcony") and area["floor_index"] != 0:
            floor_id = f"floor_{area['floor_index']}"
            add_balcony_rails(
                scene,
                area,
                building.get("walls", []),
                floor_id,
                elevation,
                building,
            )


def add_balcony_rails(scene, area, walls, floor_id, elevation, building):
    """Rail exposed balcony edges while leaving room access edges open."""
    x, y = area["x"], area["y"]
    width, length = area["width"], area["length"]
    edges = (
        ("south", (x, y), (x + width, y)),
        ("north", (x, y + length), (x + width, y + length)),
        ("west", (x, y), (x, y + length)),
        ("east", (x + width, y), (x + width, y + length)),
    )
    height, rail_thickness = 3.5, 0.12
    color = get_color(building, "trim")

    for edge_name, start, end in edges:
        horizontal = abs(end[1] - start[1]) < 1e-5
        edge_length = math.dist(start, end)
        covered = []
        for wall in walls:
            if wall.get("floor_id") != floor_id:
                continue
            wall_start, wall_end = wall["start"], wall["end"]
            if horizontal:
                if (
                    abs(wall_start["y"] - wall_end["y"]) > 0.05
                    or abs(wall_start["y"] - start[1]) > 0.05
                ):
                    continue
                wall_interval = sorted((wall_start["x"], wall_end["x"]))
                edge_origin = start[0]
            else:
                if (
                    abs(wall_start["x"] - wall_end["x"]) > 0.05
                    or abs(wall_start["x"] - start[0]) > 0.05
                ):
                    continue
                wall_interval = sorted((wall_start["y"], wall_end["y"]))
                edge_origin = start[1]

            left = max(0.0, wall_interval[0] - edge_origin)
            right = min(edge_length, wall_interval[1] - edge_origin)
            if right > left:
                covered.append((left, right))

        open_spans = []
        cursor = 0.0
        for left, right in sorted(covered):
            if left > cursor:
                open_spans.append((cursor, left))
            cursor = max(cursor, right)
        if cursor < edge_length:
            open_spans.append((cursor, edge_length))

        angle = math.atan2(end[1] - start[1], end[0] - start[0])
        for span_index, (left, right) in enumerate(open_spans):
            span_length = right - left
            if span_length < 0.5:
                continue
            midpoint = (left + right) / 2
            center = (
                start[0] + (end[0] - start[0]) / edge_length * midpoint,
                start[1] + (end[1] - start[1]) / edge_length * midpoint,
            )
            name = f"balcony_{area['id']}_{edge_name}_{span_index}"
            add_box(
                scene,
                f"{name}_top_rail",
                [span_length, rail_thickness, rail_thickness],
                [center[0], center[1], elevation + height - rail_thickness / 2],
                color,
                angle,
            )
            post_count = max(1, math.ceil(span_length / 3.0))
            for post_index in range(post_count + 1):
                position = left + span_length * post_index / post_count
                post_x = (
                    start[0] + (end[0] - start[0]) / edge_length * position
                )
                post_y = (
                    start[1] + (end[1] - start[1]) / edge_length * position
                )
                add_box(
                    scene,
                    f"{name}_post_{post_index}",
                    [rail_thickness, rail_thickness, height],
                    [post_x, post_y, elevation + height / 2],
                    color,
                    angle,
                )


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


def point_on_wall(wall, distance):
    start, end = wall["start"], wall["end"]
    dx, dy = end["x"] - start["x"], end["y"] - start["y"]
    length = math.hypot(dx, dy)
    return (
        start["x"] + dx / length * distance,
        start["y"] + dy / length * distance,
        math.atan2(dy, dx),
    )


def add_opening_details(scene, wall, openings, floor, building):
    """Add finished door leaves, glazing, and trim inside wall openings."""
    angle = math.atan2(
        wall["end"]["y"] - wall["start"]["y"],
        wall["end"]["x"] - wall["start"]["x"],
    )
    trim = get_color(building, "trim")
    glass = get_color(building, "glass")
    glass_material = get_pbr_material(
        *(int(channel) for channel in glass[:3]),
        205,
        roughness=0.16,
        metallic=0.12,
    )

    for opening in openings:
        if opening["wall_id"] != wall["wall_id"]:
            continue

        width = opening["width"]
        height = opening["height"]
        sill = opening.get("sill_height", 0)
        frame_width = min(0.12, width / 6, height / 6)
        frame_depth = wall["thickness"] + 0.06
        x, y, _ = point_on_wall(wall, opening["position"] + width / 2)
        center_z = floor["elevation"] + sill + height / 2
        is_door = opening["type"] in ("door", "main_door")

        if is_door:
            add_box(
                scene,
                f"{opening['opening_id']}_leaf",
                [
                    width - 2 * frame_width,
                    min(0.12, wall["thickness"] * 0.35),
                    height - frame_width,
                ],
                [x, y, center_z],
                get_color(building, "door"),
                angle,
            )
        elif opening["type"] == "ventilator":
            louver_height = min(0.05, height / 10)
            for index in range(3):
                louver_z = (
                    floor["elevation"]
                    + sill
                    + height * (index + 1) / 4
                )
                add_box(
                    scene,
                    f"{opening['opening_id']}_louver_{index}",
                    [width - 2 * frame_width, 0.06, louver_height],
                    [x, y, louver_z],
                    trim,
                    angle,
                )
        else:
            pane = trimesh.creation.box(
                extents=[
                    width - 2 * frame_width,
                    0.05,
                    height - 2 * frame_width,
                ]
            )
            pane.apply_transform(
                trimesh.transformations.rotation_matrix(angle, [0, 0, 1])
            )
            pane.apply_translation([x, y, center_z])
            pane.visual = TextureVisuals(material=glass_material)
            scene.add_geometry(
                pane,
                node_name=f"{opening['opening_id']}_glazing",
                geom_name=f"{opening['opening_id']}_glazing",
            )

        for side, distance in (
            ("left", opening["position"] + frame_width / 2),
            ("right", opening["position"] + width - frame_width / 2),
        ):
            frame_x, frame_y, _ = point_on_wall(wall, distance)
            add_box(
                scene,
                f"{opening['opening_id']}_{side}_frame",
                [frame_width, frame_depth, height],
                [frame_x, frame_y, center_z],
                trim,
                angle,
            )

        for edge, z in (
            ("top", floor["elevation"] + sill + height - frame_width / 2),
            ("bottom", floor["elevation"] + sill + frame_width / 2),
        ):
            add_box(
                scene,
                f"{opening['opening_id']}_{edge}_frame",
                [width, frame_depth, frame_width],
                [x, y, z],
                trim,
                angle,
            )


def find_solid_wall_spans(wall, openings, margin=0.25):
    """Return wall intervals clear of openings for facade accents."""
    start, end = wall["start"], wall["end"]
    length = math.hypot(end["x"] - start["x"], end["y"] - start["y"])
    edge_margin = min(0.75, length / 2)
    right_limit = length - edge_margin
    occupied = sorted(
        (
            max(edge_margin, opening["position"] - margin),
            min(right_limit, opening["position"] + opening["width"] + margin),
        )
        for opening in openings
        if opening["wall_id"] == wall["wall_id"]
    )

    spans = []
    cursor = edge_margin
    for left, right in occupied:
        if left > cursor:
            spans.append((cursor, left))
        cursor = max(cursor, right)
    if cursor < right_limit:
        spans.append((cursor, right_limit))
    return [(left, right) for left, right in spans if right - left >= 1.0]


def add_style_accents(scene, wall, floor, openings, style, accent, trim):
    """Place style-specific accents in solid wall areas, clear of openings."""
    spans = find_solid_wall_spans(wall, openings)
    if spans and style in ("modern_tropical", "urban_geometric"):
        left, right = max(spans, key=lambda span: span[1] - span[0])
        center = (left + right) / 2
        fin_count = 4 if style == "modern_tropical" else 3
        fin_spacing = 0.24
        fin_width = 0.14
        fin_height = min(6.5, wall["height"] - 1.0)
        color = accent if style == "modern_tropical" else trim
        for index in range(fin_count):
            position = center + (index - (fin_count - 1) / 2) * fin_spacing
            fin_x, _, angle = point_on_wall(wall, position)
            add_box(
                scene,
                f"{wall['wall_id']}_facade_fin_{index}",
                [fin_width, 0.28, fin_height],
                [
                    fin_x,
                    wall["start"]["y"] - wall["thickness"] / 2 - 0.14,
                    floor["elevation"] + 0.5 + fin_height / 2,
                ],
                color,
                angle,
            )
    elif spans and style == "warm_contemporary":
        left, right = max(spans, key=lambda span: span[1] - span[0])
        panel_width = min(2.2, right - left)
        panel_x, _, angle = point_on_wall(wall, (left + right) / 2)
        panel_height = min(6.5, wall["height"] - 1.0)
        add_box(
            scene,
            f"{wall['wall_id']}_facade_accent_panel",
            [panel_width, 0.1, panel_height],
            [
                panel_x,
                wall["start"]["y"] - wall["thickness"] / 2 - 0.05,
                floor["elevation"] + 0.5 + panel_height / 2,
            ],
            accent,
            angle,
        )

    if style in ("modern_tropical", "urban_geometric"):
        depth = 0.72 if style == "modern_tropical" else 0.48
        for opening in openings:
            if opening["type"] != "window":
                continue
            top = opening.get("sill_height", 0) + opening["height"]
            if top + 0.3 > wall["height"]:
                continue
            x, y, angle = point_on_wall(
                wall,
                opening["position"] + opening["width"] / 2,
            )
            add_box(
                scene,
                f"{opening['opening_id']}_sunshade",
                [opening["width"] + 0.4, depth, 0.12],
                [
                    x,
                    y - wall["thickness"] / 2 - depth / 2,
                    floor["elevation"] + top + 0.22,
                ],
                trim,
                angle,
            )


def add_front_facade(scene, building, floors, walls, openings):
    """Add a composed front elevation without changing the floor plan."""
    exterior_horizontal = [
        wall for wall in walls
        if wall.get("type") == "exterior"
        and not wall.get("is_half_wall")
        and abs(wall["start"]["y"] - wall["end"]["y"]) < 1e-5
    ]
    if not exterior_horizontal:
        return

    front_y = min(wall["start"]["y"] for wall in exterior_horizontal)
    front_walls = [
        wall for wall in exterior_horizontal
        if abs(wall["start"]["y"] - front_y) < 1e-5
    ]
    front_wall_ids = {wall["wall_id"] for wall in front_walls}
    facade = building.get("facade")
    facade_style = (
        facade.get("style", "warm_contemporary")
        if isinstance(facade, dict)
        else "warm_contemporary"
    )
    trim = get_color(building, "trim")
    accent = get_color(building, "door")

    for wall in front_walls:
        floor = floors[wall["floor_id"]]
        start, end = wall["start"], wall["end"]
        length = math.hypot(end["x"] - start["x"], end["y"] - start["y"])
        center_x = (start["x"] + end["x"]) / 2
        band_depth = 0.12
        add_box(
            scene,
            f"{wall['wall_id']}_facade_band",
            [length, band_depth, 0.18],
            [
                center_x,
                front_y - wall["thickness"] / 2 - band_depth / 2,
                floor["elevation"] + wall["height"] - 0.12,
            ],
            trim,
        )
        wall_openings = [
            opening for opening in openings
            if opening["wall_id"] == wall["wall_id"]
        ]
        add_style_accents(
            scene,
            wall,
            floor,
            wall_openings,
            facade_style,
            accent,
            trim,
        )

    entrance = next(
        (
            opening for opening in openings
            if opening["type"] == "main_door"
            and opening["wall_id"] in front_wall_ids
        ),
        None,
    )
    if entrance is None:
        return

    wall = next(w for w in front_walls if w["wall_id"] == entrance["wall_id"])
    floor = floors[wall["floor_id"]]
    opening_center = entrance["position"] + entrance["width"] / 2
    x, _, angle = point_on_wall(wall, opening_center)
    projection = 0.24
    face_y = front_y - wall["thickness"] / 2 - projection / 2
    sill = entrance.get("sill_height", 0)
    portal_height = min(wall["height"] - sill, entrance["height"] + 0.9)
    portal_width = entrance["width"] + 0.72
    jamb_width = 0.16

    for side, distance in (
        ("left", entrance["position"] - jamb_width / 2 - 0.18),
        ("right", entrance["position"] + entrance["width"] + jamb_width / 2 + 0.18),
    ):
        jamb_x, _, _ = point_on_wall(wall, distance)
        add_box(
            scene,
            f"entry_portal_{side}",
            [jamb_width, projection, portal_height],
            [jamb_x, face_y, floor["elevation"] + sill + portal_height / 2],
            trim,
            angle,
        )

    add_box(
        scene,
        "entry_portal_lintel",
        [portal_width, projection, 0.18],
        [
            x,
            face_y,
            floor["elevation"] + sill + portal_height - 0.09,
        ],
        trim,
        angle,
    )

    canopy_depth = 1.8 if facade_style == "minimalist" else 2.4
    canopy_thickness = 0.22
    canopy_z = min(
        floor["elevation"] + sill + entrance["height"] + 0.55,
        floor["elevation"] + wall["height"] - canopy_thickness,
    )
    add_box(
        scene,
        "entry_canopy",
        [entrance["width"] + 1.2, canopy_depth, canopy_thickness],
        [
            x,
            front_y - wall["thickness"] / 2 - canopy_depth / 2,
            canopy_z,
        ],
        accent if facade_style == "warm_contemporary" else trim,
        angle,
    )

    landing_depth = 1.2
    add_box(
        scene,
        "entry_landing",
        [entrance["width"] + 1.6, landing_depth, 0.16],
        [
            x,
            front_y - wall["thickness"] / 2 - landing_depth / 2,
            floor["elevation"] + sill - 0.08,
        ],
        get_color(building, "concrete"),
        angle,
    )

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
        add_opening_details(scene, wall, openings, floor, building)

    add_front_facade(scene, building, floors, walls, openings)

    if show_roof:
        add_roof(scene, building)

    # Keep the house and site surfaces centered within the plot.
    center_on_plot(scene, building)

    # Z-up feet -> Y-up meters (glTF convention)
    transform = trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0])
    transform[:3, :3] *= 0.3048
    scene.apply_transform(transform)

    scene.export(str(output), file_type="glb")
    print(f"3D model generated: {output}")


def generate_3D_plan(floor_plan, output="building.glb"):
    source_geometry = build_floor_plan_geometry(floor_plan)
    outdoor_areas = get_outdoor_areas(floor_plan)
    origin_x, origin_y = source_geometry["origin"]
    for area in outdoor_areas:
        area["x"] -= origin_x
        area["y"] -= origin_y

    feedback = None
    attempts = 3
    for attempt in range(attempts):
        plan = None
        try:
            plan = get_building_json(floor_plan, feedback=feedback)
            plan.update(source_geometry["geometry"])
            plan["_outdoor_areas"] = outdoor_areas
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

