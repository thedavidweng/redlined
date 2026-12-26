// Helpers for turning OpenFreeMap's Bright style into a product's own quiet map. The tiles, sprite and glyphs stay OpenFreeMap's.
// Classic script, works from file://. The palette and overrides belong to the product; the layer shapes and width maths live here.
//   IosMapStyle.BRIGHT  →  the style URL
//   IosMapStyle.build(spec)  →  a memoized layer builder for transform(); spec is the product's palette plus its overrides
//   map.setStyle(IosMapStyle.BRIGHT, { transformStyle: IosMapStyle.transform(build) })
//     swaps the style's layers before it loads; build(next) returns the layer list (next is the incoming style).
//   IosMapStyle.mute(map)  →  desaturates the sprite icons once the style has loaded (for apps whose map icons are grey)
globalThis.IosMapStyle = (() => {
  const BRIGHT = 'https://tiles.openfreemap.org/styles/bright';
  const SRC = 'openmaptiles';
  const ROADS = ['minor', 'service', 'track', 'tertiary', 'secondary', 'primary', 'trunk'];
  const LINE = ['==', ['geometry-type'], 'LineString'];
  const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']];
  const POLYGON = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
  const SURFACE = ['!', ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]]];
  const PATH_FILTER = ['all', LINE, ['==', ['get', 'class'], 'path'], ['!=', ['get', 'brunnel'], 'tunnel']];
  const SORT_KEY = ['+', ['match', ['get', 'class'], 'motorway', 6, 'trunk', 5, 'primary', 4, 'secondary', 3, 'tertiary', 2, 0], ['case', ['==', ['get', 'brunnel'], 'bridge'], 10, 0]];
  const inClass = classes => ['in', ['get', 'class'], ['literal', classes]];

  // Colour that moves from the wide-view value to the close-up value between z14 and z15.5.
  const fade = ([far, near]) => ['interpolate', ['linear'], ['zoom'], 14, far, 15.5, near];
  const colour = value => Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'string') ? fade(value) : value;

  // Width in pt at zoom z for a road class, from Bright's own two-stop curves (exponential 1.2): [zoom, width, zoom, width].
  const grow = ([z0, w0, z1, w1], fat) => z => fat * (w0 + (w1 - w0) * (1.2 ** (z - z0) - 1) / (1.2 ** (z1 - z0) - 1));
  const byClass = (table, z, fat) => ['match', ['get', 'class'],
    ['minor', 'service', 'track'], grow(table.minor, fat)(z), ['secondary', 'tertiary'], grow(table.secondary, fat)(z),
    'primary', grow(table.primary, fat)(z), grow(table.trunk, fat)(z)];
  const width = (table, fat) => ['interpolate', ['exponential', 1.2], ['zoom'], 13.5, 0, 14, byClass(table, 14, fat), 20, byClass(table, 20, fat)];

  const stopByClass = (table, extra, stop) => ['match', ['get', 'class'],
    ['minor', 'service', 'track'], table.minor[stop] + extra, ['tertiary'], table.tertiary[stop] + extra, ['secondary'], table.secondary[stop] + extra,
    'primary', table.primary[stop] + extra, table.trunk[stop] + extra];
  const stopWidth = (table, extra, base) => ['interpolate', ['exponential', base], ['zoom'], 13.5, 0, 14, stopByClass(table, extra, 0), 16, stopByClass(table, extra, 1), 18, stopByClass(table, extra, 2)];

  const zoomAt = (table, i, extra) => ['match', ['get', 'class'],
    'motorway', table.motorway[i] + extra, 'trunk', table.trunk[i] + extra, 'primary', table.primary[i] + extra,
    'secondary', table.secondary[i] + extra, 'tertiary', table.tertiary[i] + extra, table.other[i] + extra * .8];
  const zoomWidth = (table, extra) => ['interpolate', ['exponential', 2], ['zoom'], 11.5, ['*', zoomAt(table, 0, extra), .6], 12, zoomAt(table, 0, extra), 16, zoomAt(table, 1, extra), 19, ['*', zoomAt(table, 1, extra), 6]];

  function widths(spec) {
    if (spec.mode === 'bright') return { road: width(spec.road, spec.fat), edge: width(spec.edge, spec.fat) };
    if (spec.mode === 'stops') return { road: stopWidth(spec.road, 0, spec.base), edge: stopWidth(spec.road, spec.edgeExtra, spec.base) };
    return { road: zoomWidth(spec.road, 0), edge: zoomWidth(spec.road, spec.edgeExtra) };
  }

  function fill(id, sourceLayer, color, { minzoom, filter, paint = {} } = {}) {
    const layer = { id, type: 'fill', source: SRC, 'source-layer': sourceLayer };
    if (minzoom !== undefined) layer.minzoom = minzoom;
    if (filter) layer.filter = filter;
    layer.paint = { 'fill-color': colour(color), ...paint };
    return layer;
  }

  function roadColor(spec, edge) {
    const arterial = spec.road?.arterial;
    const normal = edge ? spec.colors.edge : spec.colors.road;
    if (!arterial) return colour(normal);
    const main = edge ? arterial.edge : arterial.road;
    const yellow = ['in', ['get', 'class'], ['literal', arterial.classes]];
    return ['interpolate', ['linear'], ['zoom'], 14, ['case', yellow, main[0], normal[0]], 15.5, ['case', yellow, main[1], normal[1]]];
  }

  function roadLayer(id, spec, filter, lineWidth, edge) {
    const road = spec.road ?? {};
    const layout = {};
    if (!id.startsWith('bridge')) layout['line-cap'] = 'round';
    layout['line-join'] = 'round';
    if (road.sortKey) layout['line-sort-key'] = SORT_KEY;
    const layer = { id, type: 'line', source: SRC, 'source-layer': 'transportation', minzoom: road.minzoom ?? 14 };
    if (road.filterFirst) {
      layer.filter = filter;
      layer.layout = layout;
    } else {
      layer.layout = layout;
      layer.filter = filter;
    }
    layer.paint = { 'line-color': roadColor(spec, edge), 'line-width': lineWidth };
    return layer;
  }

  function pathLayer(spec) {
    const path = spec.path;
    const paint = { 'line-color': colour(path.color ?? spec.colors.road) };
    if (path.dasharray) paint['line-dasharray'] = path.dasharray;
    paint['line-width'] = path.width;
    return { id: 'path', type: 'line', source: SRC, 'source-layer': 'transportation', minzoom: path.minzoom ?? 15, filter: PATH_FILTER, paint };
  }

  function roadLabelLayer(spec, roads) {
    const label = spec.roadLabel ?? {};
    const classes = label.path ? [...roads, 'path'] : roads;
    return { id: 'road-label', type: 'symbol', source: SRC, 'source-layer': 'transportation_name', minzoom: label.minzoom ?? 15, filter: inClass(classes),
      layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-rotation-alignment': 'map', 'text-size': label.size ?? 13 },
      paint: { 'text-color': label.color ?? spec.colors.label, 'text-halo-color': label.halo ?? spec.colors.ground, 'text-halo-width': label.haloWidth ?? 1.5 } };
  }

  function poiLayer(spec) {
    const poi = spec.poi ?? {};
    const [rankOp, rankValue] = poi.rank ?? ['>=', 1];
    const layout = {};
    if (poi.icon !== false) {
      layout['icon-image'] = ['get', 'class'];
      layout['icon-size'] = poi.icon ?? .85;
      layout['text-anchor'] = 'top';
    }
    layout['text-field'] = NAME;
    layout['text-font'] = ['Noto Sans Regular'];
    layout['text-max-width'] = poi.maxWidth;
    if (poi.offset !== undefined) layout['text-offset'] = [0, poi.offset];
    layout['text-size'] = poi.size;
    if (poi.padding !== undefined) layout['text-padding'] = poi.padding;
    const paint = {};
    if (poi.opacity !== undefined) paint['icon-opacity'] = poi.opacity;
    paint['text-color'] = poi.color ?? spec.colors.label;
    paint['text-halo-color'] = poi.halo ?? spec.colors.ground;
    paint['text-halo-width'] = poi.haloWidth ?? 1.5;
    return { id: 'poi', type: 'symbol', source: SRC, 'source-layer': 'poi', minzoom: poi.minzoom ?? 15.5,
      filter: ['all', [rankOp, ['get', 'rank'], rankValue], inClass(poi.classes)], layout, paint };
  }

  function layerList(spec) {
    const roads = spec.roads ?? ROADS;
    const road = spec.road ?? {};
    const widthSpec = widths(spec.width);
    const roadFilter = ['all', LINE, road.includeBridges ? ['!=', ['get', 'brunnel'], 'tunnel'] : SURFACE, inClass(roads)];
    const bridgeFilter = ['all', LINE, ['==', ['get', 'brunnel'], 'bridge'], inClass(roads)];
    const grassClasses = spec.grass?.classes ?? 'grass';
    const grassFilter = Array.isArray(grassClasses) ? inClass(grassClasses) : ['==', ['get', 'class'], grassClasses];
    const layers = [
      { id: 'background', type: 'background', paint: { 'background-color': colour(spec.colors.ground) } },
      fill('grass', 'landcover', spec.colors.park, { filter: grassFilter }),
      fill('park', 'park', spec.colors.park),
      fill('water', 'water', spec.colors.water, spec.water?.includeTunnel ? {} : { filter: ['!=', ['get', 'brunnel'], 'tunnel'] }),
    ];
    if (spec.building) {
      const paint = {};
      if (spec.building.antialias !== undefined) paint['fill-antialias'] = spec.building.antialias;
      if (spec.colors.blockEdge !== undefined) paint['fill-outline-color'] = spec.colors.blockEdge;
      layers.push(fill('building', 'building', spec.colors.block, { minzoom: spec.building.minzoom ?? 14, paint }));
    }
    layers.push(
      fill('plaza', 'transportation', spec.colors.road, { filter: POLYGON, paint: { 'fill-antialias': false } }),
      roadLayer('road-edge', spec, roadFilter, widthSpec.edge, true),
      roadLayer('road', spec, roadFilter, widthSpec.road, false),
    );
    if (spec.path) layers.push(pathLayer(spec));
    if (spec.bridges !== false) {
      layers.push(
        roadLayer('bridge-edge', spec, bridgeFilter, widthSpec.edge, true),
        roadLayer('bridge', spec, bridgeFilter, widthSpec.road, false),
      );
    }
    layers.push(roadLabelLayer(spec, roads), poiLayer(spec));
    return layers;
  }

  // Layer construction is pure in spec, so keep one array per spec. Every transform then copies only the incoming style envelope.
  const layerCache = new WeakMap();
  function build(spec) {
    return () => {
      let layers = layerCache.get(spec);
      if (!layers) layerCache.set(spec, layers = layerList(spec));
      return layers;
    };
  }

  const transform = build => (previous, next) => ({ ...next, layers: build(next) });

  // Grey the sprite's coloured icons in place (alpha untouched).
  function mute(map) {
    for (const id of map.listImages()) {
      const { data } = map.getImage(id) ?? {};
      if (!data) continue;
      const px = new Uint8ClampedArray(data.data);
      for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8;
      try { map.updateImage(id, { width: data.width, height: data.height, data: px }); } catch {}
    }
  }

  return { BRIGHT, transform, build, mute };
})();
