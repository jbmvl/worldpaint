// Monténégro — les régions naturelles du pays. Le dossier est décrit dans `index.js`.

export default {
  country: 'me',
  defaults: {
    sparse: ['buildings'],
  },
  regions: [
    {
      id: 'littoral_montenegrin',
      name: 'Bouches de Kotor et littoral',
      anchors: [[18.65, 42.43], [18.95, 42.25], [19.2, 42.0]],
      matrix: 'garrigue',
      stone: 'limestone',
      building: 'light_stone_curved_tile',
      farming: ['olive', 'orchard', 'vineyard', 'fallow'],
      trees: ['holm_oak', 'olive', 'aleppo_pine'],
    },
    {
      id: 'vieux_montenegro',
      name: 'Vieux Monténégro',
      anchors: [[18.95, 42.55]],
      matrix: 'bare_rock',
      stone: 'limestone',
      building: 'light_stone_stone_slab',
      farming: ['fallow'],
      trees: ['oak', 'hornbeam', 'juniper'],
    },
    {
      id: 'zeta_skadar',
      name: 'Zeta et Skadar',
      anchors: [[19.25, 42.35]],
      matrix: 'openfield_cropland',
      stone: 'alluvium',
      building: 'rendered_curved_tile',
      farming: ['vineyard', 'orchard', 'cereal', 'fallow'],
      trees: ['poplar', 'oak', 'olive'],
    },
    {
      id: 'durmitor',
      name: 'Durmitor et Brda',
      anchors: [[19.05, 43.1], [19.6, 42.85]],
      matrix: 'alpine_pasture',
      stone: 'limestone',
      building: 'timber_stone_slab',
      farming: ['fallow'],
      trees: ['spruce', 'black_pine', 'fir'],
    },
  ],
};
