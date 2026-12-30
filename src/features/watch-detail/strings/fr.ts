// B-6.11 (PRD PUB-16): the watch page in French, written 30 Dec 2026 from ./en.ts. Brand names, references, currency
// codes and numbers stay as they are. French puts a no-break space (\u00a0) before a colon.
import type { WatchStrings } from './index'

const plural = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`

export const fr: WatchStrings = {
  specs: {
    reference: 'Référence',
    case: 'Boîtier',
    diameter: 'Diamètre',
    thickness: 'Épaisseur',
    dial: 'Cadran',
    strap: 'Bracelet',
    movement: 'Mouvement',
    calibre: 'Calibre',
    powerReserve: 'Réserve de marche',
    waterResistance: 'Étanchéité',
    complications: 'Complications',
    edition: 'Édition',
    years: 'Années de production',
  },
  mm: (n) => `${n} mm`,
  yearsFromTo: (from, to) => `De ${from} à ${to}`,
  yearsSince: (from) => `Depuis ${from}`,
  hours: (n) => plural(n, 'heure', 'heures'),
  metres: (n) => `${n} m`,
  limitedTo: (n) => `Série limitée à ${plural(n, 'exemplaire', 'exemplaires')}`,

  position: {
    above: 'Prix du marché supérieur au prix public',
    around: 'Prix du marché proche du prix public',
    below: 'Prix du marché inférieur au prix public',
  },
  basis: {
    brand_list_price: 'le prix catalogue de la marque',
    auction_results: 'des résultats d’enchères',
    dealer_listings: 'des annonces de revendeurs',
    mixed: 'des sources diverses',
  },
  estimate: 'Estimation\u00a0:',
  estimateRange: { lead: 'de ', between: ' à ', tail: '' },
  estimateFrom: { lead: 'à partir de ', tail: '' },
  estimateUpTo: { lead: 'jusqu’à ', tail: '' },
  basedOn: (basis, day) => `(d’après ${basis}${day ? `, ${day}` : ''})`,
  sourceNumber: (n) => `source ${n}`,

  months: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  comma: ', ',

  retailPrice: 'Prix public\u00a0:',
  asOf: (day) => `en date de ${day}`,
  source: 'source',

  underRetail: 'Sous le prix public',
  seeInStore: (brand) => `Voir les montres ${brand} de notre boutique`,
  priceSection: 'Prix',
  detailsSection: 'Caractéristiques',
  otherVersions: 'Autres versions de ce modèle',

  chartCaption:
    'Seuls les prix annuels enregistrés sont indiqués\u00a0; rien n’est tracé entre les années.',
  chartLabel: (list) => `Prix annuels\u00a0: ${list}`,

  close: 'Fermer',

  layout: {
    allBrands: 'Toutes les marques',
    breadcrumb: 'Fil d’Ariane',
    inProduction: 'en production',
    discontinued: 'production arrêtée',
    uniqueOrCommission: 'pièce unique ou commande spéciale',
    uniquePiece: 'Pièce unique',
    limitedEdition: 'série limitée',
    listSeparator: ', ',
    lastChecked: (day) => `Dernière vérification des informations\u00a0: ${day}`,
    yearlyPrices: 'Prix annuels',
    photosOf: (title) => `Photos\u00a0: ${title}`,
    photo: 'Photo ',
    photoPosition: (at, count) => `${at} sur ${count}`,
    previousPhoto: 'Photo précédente',
    nextPhoto: 'Photo suivante',
  },
}
