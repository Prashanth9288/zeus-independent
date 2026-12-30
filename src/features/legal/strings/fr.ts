// DRAFT translation — must be reviewed by counsel (AP-25) before this language is switched on.
// B-6.11 (PRD PUB-16): the legal lines in French, written 30 Dec 2026 from the English in ../wording.ts. Until counsel
// has approved them in writing, LEGAL_REVIEW in ./index.ts says 'draft', and tests/unit/page-blocks/languages.test.tsx
// fails if French is switched on (src/lib/seo/languages.ts) before that.
import type { LegalStrings } from './index'

export const fr: LegalStrings = {
  estimateDisclaimer:
    'Les estimations sont données à titre indicatif, d’après des ventes et des annonces publiques. Elles ne constituent ni une offre, ni une évaluation, ni un prix de vente.',
  writtenQuoteLine: 'Le prix définitif est indiqué dans un devis écrit envoyé sur WhatsApp.',
  dutiesNotice:
    'Les acheteurs paient les droits et taxes d’importation éventuellement dus dans leur pays.',
  dealerNotice: 'Nous ne sommes pas un revendeur agréé de cette marque, sauf mention contraire.',
  trustPromises: [
    'Nous vérifions l’authenticité de chaque montre avant de l’expédier. Si vous nous signalez un doute dans les 7 jours suivant la livraison et qu’il soit prouvé, conformément à nos conditions, que la montre n’est pas authentique, nous vous remboursons l’intégralité du prix payé.',
    'Si votre montre arrive endommagée, prévenez-nous dans les 24 heures suivant la livraison. Si nous acceptons votre réclamation, nous remplaçons la montre ou nous vous la remboursons.',
  ],
  retailPriceLabel: 'Prix catalogue officiel de la marque pour une pièce neuve',
  undatedPrice: 'date non renseignée',
  unverifiedMarker: 'non vérifié',
  modelScopeLabel: 'pour ce modèle, toutes versions confondues',
  aboutPrices: 'À propos des prix',
  // French puts a no-break space before a colon.
  photo: 'Photo\u00a0: ',
  source: 'source',
  removePhoto: 'Demandez-nous de la retirer',
}
