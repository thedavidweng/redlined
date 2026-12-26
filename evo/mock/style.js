// Evo's Mapbox Streets look: saturated blue water, beige-grey land, green parks, white roads with yellow arterials and dark labels.
// Classic script (file://). The layer builders, width curves and transform are the shared ../../_ios/map-style.js.
//   map.setStyle(IosMapStyle.BRIGHT, { transformStyle: EvoStyle.transform })  →  swaps the layers before the style loads
globalThis.EvoStyle = (() => {
  const WIDTH = { motorway: [1.6, 17], trunk: [1.5, 16], primary: [1.2, 15], secondary: [.9, 12], tertiary: [.7, 9.5], other: [.4, 6.5] };
  const spec = {
    colors: { ground: ['#e4e4e0', '#cce0e0'], park: ['#b4e49c', '#a0e0a4'], water: ['#74ccf0', '#6accee'], road: ['#ffffff', '#e4f8fc'], edge: ['#d2d4d4', '#bfd3d6'], label: '#3b4044' },
    roads: ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track'],
    width: { mode: 'zoom', edgeExtra: 1.4, road: WIDTH },
    road: { minzoom: 11.5, filterFirst: true, sortKey: true, includeBridges: true,
      arterial: { classes: ['motorway', 'trunk', 'primary'], road: ['#fae79a', '#e4f8fc'], edge: ['#e8cd6a', '#bfd3d6'] } },
    grass: { classes: ['grass', 'wood'] },
    water: { includeTunnel: true },
    bridges: false,
    path: { color: '#fff', dasharray: [1, 1.6], width: ['interpolate', ['linear'], ['zoom'], 15, 1, 19, 3] },
    roadLabel: { minzoom: 12, size: ['interpolate', ['linear'], ['zoom'], 12, 10.5, 16, 15], halo: 'rgba(255,255,255,.7)', haloWidth: 1.2 },
    poi: { minzoom: 12, rank: ['<=', 8], icon: 1.1, maxWidth: 7, offset: .7, size: ['interpolate', ['linear'], ['zoom'], 12.5, 11, 16, 15], halo: 'rgba(255,255,255,.55)', haloWidth: 1.2,
      color: ['match', ['get', 'class'], ['park', 'zoo'], '#2e6d1a', '#6b5645'],
      classes: ['restaurant', 'fast_food', 'cafe', 'bar', 'college', 'school', 'library', 'park', 'stadium', 'museum', 'attraction', 'harbor', 'grocery', 'hospital', 'lodging', 'theatre', 'cinema', 'zoo', 'camera'] },
  };
  return { transform: IosMapStyle.transform(IosMapStyle.build(spec)) };
})();
