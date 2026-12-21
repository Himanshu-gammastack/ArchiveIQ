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
- Select one facade style in the "facade" object. Make the front elevation
  read as a deliberately composed, finished residence, not a plain box:
  use a strong entry, layered depth, and a restrained combination of vertical
  and horizontal accents. The renderer adds style-specific geometry, so keep
  the room layout and openings as the source of truth.
- Choose styles based on the house proportions and vary them between designs:
  modern_tropical (deep shades and vertical fins), warm_contemporary (warm
  cladding and a framed entry), minimalist (crisp planes and a restrained
  canopy), or urban_geometric (asymmetric bands and vertical accents).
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
FACADE_STYLES = (
    "modern_tropical",
    "warm_contemporary",
    "minimalist",
    "urban_geometric",
)

SCHEMA = obj(
    building=obj(plot=SIZE, building_footprint=SIZE),
    floors=arr(obj(floor_id=S, elevation=N, slab_thickness=N)),
    walls=arr(obj(wall_id=S, floor_id=S, start=POINT, end=POINT, thickness=N,
                  height=N, type=enum("exterior", "interior"),
                  material=enum("wall", "exterior_wall"))),
    openings=arr(obj(opening_id=S, wall_id=S,
                     type=enum("main_door", "door", "window", "ventilator"),
                     position=N, width=N, height=N, sill_height=N)),
    facade=obj(style=enum(*FACADE_STYLES)),
    exterior=obj(
        roof=obj(elevation=N, overhang=N, material=enum("roof")),
    ),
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
            facade = building.get("facade")
            if (
                not isinstance(facade, dict)
                or facade.get("style") not in FACADE_STYLES
            ):
                raise ValueError("The facade must use a supported design style")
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
                "is_balcony": bool(
                    re.search(r"\bbalcony\b", label)
                ),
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

        if area.get("is_balcony"):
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

