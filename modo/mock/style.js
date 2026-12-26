// Modo's light-grey Mapbox look: grey ground, white roads with a faint edge, soft green parks, pale water and grey POI labels.
// Classic script (file://). The layer builders, width curves, transform and sprite greying are the shared ../../_ios/map-style.js.
//   map.setStyle(IosMapStyle.BRIGHT, { transformStyle: ModoStyle.transform })  →  swaps the layers before the style loads
globalThis.ModoStyle = (() => {
  const WIDTH = { minor: [1.5, 5, 18], tertiary: [3, 9, 24], secondary: [4, 11, 28], primary: [5, 13, 30], trunk: [5, 13, 30] };
  const spec = {
    colors: { ground: '#eff0f0', park: '#d9ead3', water: '#bfe0f3', road: '#fff', edge: '#e4e5e5', label: '#727679' },
    width: { mode: 'stops', base: 1.6, edgeExtra: 1.5, road: WIDTH },
    path: { width: ['interpolate', ['exponential', 1.2], ['zoom'], 15, 1.2, 20, 4] },
    roadLabel: { minzoom: 14.5, path: true, size: 13 },
    poi: { minzoom: 15, icon: .85, maxWidth: 8, offset: .6, size: 13, opacity: .8,
      classes: ['restaurant', 'lodging', 'school', 'college', 'library', 'park', 'harbor', 'museum', 'theatre', 'hospital', 'railway', 'cafe'] },
  };
  return { transform: IosMapStyle.transform(IosMapStyle.build(spec)), mute: IosMapStyle.mute };
})();
