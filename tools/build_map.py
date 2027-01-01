"""Builds the demo map of Utrecht from Overture Maps data.

Writes assets/utrecht.webp (basemap) and assets/utrecht-data.js (criterion
grids and labels). Run from the repository root:

    pip install pyarrow pandas shapely scipy numpy pillow
    python3 tools/build_map.py
"""
import base64, json, os
import numpy as np, pandas as pd, shapely
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt
import pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.fs as fs, pyarrow.parquet as pq
from concurrent.futures import ThreadPoolExecutor
RELEASE = '2026-12-16.0'
# Honour a proxy and custom CA bundle when the environment sets them
options = {}
if os.environ.get('HTTPS_PROXY'):
    options['proxy_options'] = os.environ['HTTPS_PROXY']
if os.environ.get('SSL_CERT_FILE'):
    options['tls_ca_file_path'] = os.environ['SSL_CERT_FILE']
s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', **options)
os.makedirs('build', exist_ok=True)
W, S, E, N = 5.055, 52.05, 5.185, 52.13
flt = ((pc.field('bbox','xmin') < E) & (pc.field('bbox','xmax') > W) &
       (pc.field('bbox','ymin') < N) & (pc.field('bbox','ymax') > S))
def get(item):
    theme, t, cols = item
    d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={t}/', filesystem=s3)
    tab = d.to_table(filter=flt, columns=cols)
    pq.write_table(tab, f'build/{t}.parquet')
    print(t, tab.num_rows, flush=True)
base = ['geometry','subtype','class','names']
items = [('base','water',base), ('base','land_use',base), ('base','land',base),
         ('base','infrastructure',base), ('transportation','segment',base), ('buildings','building',['geometry'])]
with ThreadPoolExecutor(6) as ex: list(ex.map(get, items))

SIZE, GRID = 4000, 128  # drawing resolution (downsampled 2x) and analysis cells
CLIP = shapely.box(W, S, E, N)
METRES = (E - W) * 111320 * np.cos(np.radians((S + N) / 2))

def load(name):
    d = pd.read_parquet(f'build/{name}.parquet')
    d['geom'] = shapely.intersection(shapely.make_valid(shapely.from_wkb(d.geometry.values)), CLIP)
    return d[~shapely.is_empty(d.geom.values)]

def parts(geom):
    if hasattr(geom, 'geoms'):
        for g in geom.geoms:
            yield from parts(g)
    else:
        yield geom

def xy(coords, size):
    return [((x - W) / (E - W) * size, (N - y) / (N - S) * size) for x, y, *_ in coords]

def draw(image, geoms, fill=None, line=None, width=1):
    pen = ImageDraw.Draw(image)
    size = image.width
    for geom in geoms:
        for g in parts(geom):
            if g.geom_type == 'Polygon' and fill is not None:
                mask = Image.new('L', image.size, 0) if g.interiors else None
                if mask is None:
                    pen.polygon(xy(g.exterior.coords, size), fill=fill)
                    continue
                # Polygons with holes (islands, courtyards) go through a mask
                x0, y0, x1, y1 = g.bounds
                (left, top), (right, bottom) = xy([(x0, y1), (x1, y0)], size)
                box = (int(left), int(top), int(right) + 2, int(bottom) + 2)
                mask = Image.new('L', (box[2] - box[0], box[3] - box[1]), 0)
                m = ImageDraw.Draw(mask)
                shift = lambda ring: [(x - box[0], y - box[1]) for x, y in xy(ring.coords, size)]
                m.polygon(shift(g.exterior), fill=255)
                for hole in g.interiors:
                    m.polygon(shift(hole), fill=0)
                image.paste(fill, box, mask)
            elif g.geom_type == 'LineString' and line is not None:
                pen.line(xy(g.coords, size), fill=line, width=width, joint='curve')

water, use, land, roads, buildings, infra = (load(n) for n in
    ('water', 'land_use', 'land', 'segment', 'building', 'infrastructure'))

water = water[~water['class'].isin(['sea', 'swimming_pool', 'wastewater'])]
surface = water[shapely.get_dimensions(water.geom.values) == 2].geom.values
streams = water[shapely.get_dimensions(water.geom.values) == 1]
channels = streams[streams['class'].isin(['river', 'canal', 'moat'])].geom.values
ditches = streams[~streams['class'].isin(['river', 'canal', 'moat'])].geom.values
parks = use[use['class'].isin(['park', 'nature_reserve', 'recreation_ground', 'golf_course'])].geom.values
woods = land[land['class'].isin(['forest', 'wood'])].geom.values
grass = land[land['class'].isin(['grass', 'grassland', 'scrub', 'wetland'])].geom.values
fields = use[use['class'].isin(['grass', 'meadow', 'allotments', 'orchard', 'pitch'])].geom.values

# Basemap
base = Image.new('RGB', (SIZE, SIZE), (12, 24, 22))
draw(base, fields, fill=(17, 38, 31))
draw(base, grass, fill=(18, 40, 32))
draw(base, parks, fill=(21, 52, 38))
draw(base, woods, fill=(25, 62, 42))
draw(base, surface, fill=(36, 84, 128))
draw(base, channels, line=(36, 84, 128), width=7)
draw(base, ditches, line=(30, 66, 98), width=2)
draw(base, buildings.geom.values, fill=(62, 80, 76))
road = roads[roads.subtype == 'road']
for classes, colour, width in [
        (['footway', 'path', 'cycleway', 'steps', 'track', 'bridleway', 'pedestrian'], (52, 70, 66), 2),
        (['residential', 'living_street', 'service', 'unclassified', 'unknown'], (92, 112, 108), 3),
        (['tertiary', 'secondary'], (150, 172, 166), 7),
        (['primary', 'trunk'], (205, 190, 140), 10),
        (['motorway'], (235, 176, 92), 13)]:
    draw(base, road[road['class'].isin(classes)].geom.values, line=colour, width=width)
draw(base, roads[roads.subtype == 'rail'].geom.values, line=(208, 140, 200), width=4)
base.resize((SIZE // 2, SIZE // 2), Image.LANCZOS).save('assets/utrecht.webp', quality=78, method=6)

# Criterion grids: distance in metres from every cell to the nearest feature
def mask(layers):
    image = Image.new('L', (GRID * 4, GRID * 4), 0)
    for geoms, kwargs in layers:
        draw(image, geoms, **kwargs)
    return np.array(image) > 0

def to_grid(values):
    return values.reshape(GRID, 4, GRID, 4).mean(axis=(1, 3))

def distance(m):
    return to_grid(distance_transform_edt(~m) * (METRES / (GRID * 4)))

names = ['Utrecht Centraal', 'Utrecht Vaartsche Rijn', 'Utrecht Lunetten',
         'Utrecht Leidsche Rijn', 'Utrecht Zuilen', 'Utrecht Overvecht']
infra['name'] = infra['names'].map(lambda n: (n or {}).get('primary'))
stops = infra[(infra['class'] == 'railway_station') & infra['name'].isin(names)].drop_duplicates('name')
assert len(stops) == len(names), sorted(stops['name'])
stations = [(r['name'], r.geom.centroid) for _, r in stops.iterrows()]

wet = mask([(surface, {'fill': 255}), (channels, {'line': 255, 'width': 1})])
green = mask([(parks[shapely.area(parks) > 1.3e-6], {'fill': 255}),
              (woods[shapely.area(woods) > 1.3e-6], {'fill': 255})])
rail = mask([([p.buffer(0.0003) for _, p in stations], {'fill': 255})])

def pack(values, step):
    return base64.b64encode(np.clip(values / step, 0, 255).round().astype(np.uint8).tobytes()).decode()

def position(lon, lat):
    return [round((lon - W) / (E - W), 4), round((N - lat) / (N - S), 4)]

data = {
    'grid': GRID,
    'step': 20,  # metres per stored unit
    'station': pack(distance(rail), 20),
    'water': pack(distance(wet), 20),
    'green': pack(distance(green), 20),
    'excluded': pack(to_grid(wet * 1.0) > 0.4, 1),
    'stations': [[n.replace('Utrecht ', ''), *position(p.x, p.y)] for n, p in stations],
    'places': [[n, *position(x, y)] for n, x, y in [
        ('Domtoren', 5.1245, 52.0928), ('Science Park', 5.1710, 52.0875),
        ('Amelisweerd', 5.1530, 52.0715), ('Kanaleneiland', 5.0950, 52.0710),
        ('Lombok', 5.0955, 52.0935), ('Wittevrouwen', 5.1320, 52.0975)]],
}
with open('assets/utrecht-data.js', 'w') as f:
    f.write('// Generated by tools/build_map.py. Map data: OpenStreetMap contributors, Overture Maps Foundation\n')
    f.write(f'const UTRECHT = {json.dumps(data, separators=(",", ":"))};\n')
