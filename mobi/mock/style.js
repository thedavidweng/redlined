// Mobi's near-white Mapbox look: white roads with grey-lilac edges, pale blocks, no sidewalk dashes and text-only POI labels.
// Classic script (file://). The layer builders, width curves and transform are the shared ../../_ios/map-style.js.
//   map.setStyle(IosMapStyle.BRIGHT, { transformStyle: MobiStyle.transform })  →  swaps the layers before the style loads
globalThis.MobiStyle = (() => {
  const WIDTH = { minor: [14, 2.5, 20, 11.5], secondary: [8, .5, 20, 13], primary: [9, .5, 20, 18], trunk: [7, .5, 20, 18] };
  const EDGE_WIDTH = { minor: [14, 3.6, 20, 13.5], secondary: [8, 1.3, 20, 15], primary: [9, 1.3, 20, 20], trunk: [7, 1.3, 20, 20] };
  const FOOD = ['restaurant', 'fast_food', 'cafe', 'bar', 'ice_cream', 'bakery', 'pub'];
  const spec = {
    colors: { ground: '#f9fafb', park: '#f1faf1', water: '#e6eef5', block: '#f1f3f4', blockEdge: '#d9dce1', road: '#fff', edge: '#d2d5e2' },
    width: { mode: 'bright', fat: 1.05, road: WIDTH, edge: EDGE_WIDTH },
    building: {},
    roadLabel: { minzoom: 15, size: 12, color: '#2b2b2b' },
    poi: { minzoom: 15.5, icon: false, maxWidth: 7, size: 11.5, padding: 10,
      color: ['match', ['get', 'class'], FOOD, '#b44b0c', '#60544c'],
      classes: [...FOOD, 'lodging', 'school', 'college', 'library', 'park', 'harbor', 'grocery', 'shop', 'dentist', 'fitness_centre', 'museum', 'theatre', 'cinema', 'bank', 'hospital', 'clothing_store'] },
  };
  return { transform: IosMapStyle.transform(IosMapStyle.build(spec)) };
})();
