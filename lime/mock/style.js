// Lime's quiet map: pale grey ground, white roads with a thin grey edge, green parks, pale water and small grey POI labels.
// Classic script (file://). The layer builders, width curves, transform and sprite greying are the shared ../../_ios/map-style.js.
//   map.setStyle(IosMapStyle.BRIGHT, { transformStyle: LimeStyle.transform })  →  swaps the layers before the style loads
globalThis.LimeStyle = (() => {
  const WIDTH = { minor: [14, 2.5, 20, 11.5], secondary: [8, .5, 20, 13], primary: [9, .5, 20, 18], trunk: [7, .5, 20, 18] };
  const EDGE_WIDTH = { minor: [14, 4, 20, 15], secondary: [8, 1.5, 20, 17], primary: [9, 1.5, 20, 22], trunk: [7, 1.5, 20, 22] };
  const spec = {
    colors: { ground: '#f7f7f7', park: '#cef8ce', water: '#cee4fd', block: '#e0e0e0', road: '#fff', edge: '#e6e6e6', label: '#7b8387' },
    width: { mode: 'bright', fat: 1.15, road: WIDTH, edge: EDGE_WIDTH },
    building: { antialias: false },
    path: { dasharray: [1.1, 1.1], width: ['interpolate', ['exponential', 1.2], ['zoom'], 15, 1.2, 20, 4] },
    roadLabel: { minzoom: 15, path: true, size: 13 },
    poi: { minzoom: 15.5, icon: .85, maxWidth: 9, offset: .6, size: 12, opacity: .8,
      classes: ['restaurant', 'fast_food', 'cafe', 'bar', 'lodging', 'school', 'college', 'library', 'park', 'harbor', 'grocery', 'shop', 'dentist', 'fitness_centre'] },
  };
  return { transform: IosMapStyle.transform(IosMapStyle.build(spec)), mute: IosMapStyle.mute };
})();
