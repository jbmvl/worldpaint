// Luxembourg — les régions naturelles du pays. Le dossier est décrit dans `index.js`.

export default {
  country: 'lu',
  defaults: {},
  regions: [
    {
      id: 'gutland',
      name: 'Gutland',
      anchors: [[6.1, 49.7], [5.6, 49.68], [6.35, 49.75]],
      matrix: 'openfield_cropland',
      stone: 'sandstone',
      building: 'rendered_slate',
      farming: ['cereal', 'maize', 'rapeseed', 'fallow'],
      trees: ['beech', 'oak', 'spruce'],
    },
  ],
};
