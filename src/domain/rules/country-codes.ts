// B-5.8 (moved here in B-6.12, so the quote form in the browser offers the same list): the country codes a lead may
// carry: exactly Shopify's CountryCode enum of Admin API 2026-10 (what customerCreate accepts for an address), less
// AN (Netherlands Antilles, dissolved in 2010) and ZZ (unknown region).
// It mostly follows ISO 3166-1 alpha-2, but a US territory (AS, GU, MP, PR, VI, ...) is sent as US, Antarctica has no
// code, and Ascension (AC), Tristan da Cunha (TA) and Kosovo (XK) have their own. A plain list with no server code in
// it, so a form in the browser can use the same list (B-6.12).
const CODES =
  'AC AD AE AF AG AI AL AM AO AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO ' +
  'JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MK ML MM MN MO MQ MR ' +
  'MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PS PT PY QA RE RO ' +
  'RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT ' +
  'TV TW TZ UA UG UM US UY UZ VA VC VE VG VN VU WF WS XK YE YT ZA ZM ZW'

export const COUNTRY_CODES: readonly string[] = CODES.split(' ')
const KNOWN = new Set(COUNTRY_CODES)

export const isCountryCode = (value: string): boolean => KNOWN.has(value)
