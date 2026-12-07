// Kosovo — les régions naturelles du pays. Le dossier est décrit dans `index.js`.

export default {
  country: 'xk',
  defaults: {
    sparse: ['buildings'],
  },
  regions: [
    {
      id: 'plaine_kosovo',
      name: 'Plaine du Kosovo',
      anchors: [[21.1, 42.7], [21.25, 42.4]],
      matrix: 'openfield_cropland',
      stone: 'alluvium',
      building: 'rendered_flat_tile',
      farming: ['cereal', 'maize', 'fallow'],
      trees: ['oak', 'poplar', 'ash'],
    },
    {
      id: 'dukagjin_metohija',
      name: 'Dukagjin-Metohija',
      anchors: [[20.45, 42.48]],
      matrix: 'openfield_cropland',
      stone: 'alluvium',
      building: 'rendered_flat_tile',
      farming: ['vineyard', 'maize', 'cereal', 'orchard'],
      trees: ['oak', 'poplar', 'chestnut'],
    },
    {
      id: 'sar_prokletije',
      name: 'Šar et Prokletije',
      anchors: [[20.9, 42.15], [20.1, 42.62]],
      matrix: 'alpine_pasture',
      stone: 'limestone',
      building: 'dark_stone_stone_slab',
      farming: ['fallow'],
      trees: ['beech', 'black_pine', 'fir'],
    },
  ],
};
