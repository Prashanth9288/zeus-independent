// B-6.11 (PRD PUB-16): the watch page in Hindi, written 30 Dec 2026 from ./en.ts. Brand names, references, currency
// codes and numbers stay as they are. Hindi puts "से" (from) and "तक" (to) after the figure, so the estimate words have
// a lead and a tail.
import type { WatchStrings } from './index'

export const hi: WatchStrings = {
  specs: {
    reference: 'रेफ़रेंस',
    case: 'केस',
    diameter: 'व्यास',
    thickness: 'मोटाई',
    dial: 'डायल',
    strap: 'स्ट्रैप या ब्रेसलेट',
    movement: 'मूवमेंट',
    calibre: 'कैलिबर',
    powerReserve: 'पावर रिज़र्व',
    waterResistance: 'जल प्रतिरोध',
    complications: 'कॉम्प्लिकेशन',
    edition: 'संस्करण',
    years: 'वर्ष',
  },
  mm: (n) => `${n} मिमी`,
  yearsFromTo: (from, to) => `${from} से ${to} तक`,
  yearsSince: (from) => `${from} से अब तक`,
  hours: (n) => `${n} ${n === 1 ? 'घंटा' : 'घंटे'}`,
  metres: (n) => `${n} मीटर`,
  limitedTo: (n) => `केवल ${n} पीस तक सीमित`,

  position: {
    above: 'बाज़ार भाव खुदरा कीमत से ऊपर',
    around: 'बाज़ार भाव खुदरा कीमत के आसपास',
    below: 'बाज़ार भाव खुदरा कीमत से नीचे',
  },
  basis: {
    brand_list_price: 'ब्रांड की सूची कीमत',
    auction_results: 'नीलामी के नतीजों',
    dealer_listings: 'डीलरों की लिस्टिंग',
    mixed: 'मिले-जुले स्रोतों',
  },
  estimate: 'अनुमान:',
  estimateRange: { lead: '', between: ' से ', tail: ' तक' },
  estimateFrom: { lead: '', tail: ' से शुरू' },
  estimateUpTo: { lead: '', tail: ' तक' },
  basedOn: (basis, day) => `(${basis} के आधार पर${day ? `, ${day}` : ''})`,
  sourceNumber: (n) => `स्रोत ${n}`,

  months: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्तूबर', 'नवंबर', 'दिसंबर'],
  comma: ', ',

  retailPrice: 'खुदरा कीमत:',
  asOf: (day) => `${day} के अनुसार`,
  source: 'स्रोत',

  underRetail: 'खुदरा कीमत से कम',
  seeInStore: (brand) => `हमारे स्टोर में ${brand} की घड़ियाँ देखें`,
  priceSection: 'कीमत',
  detailsSection: 'विवरण',
  otherVersions: 'इस मॉडल के अन्य संस्करण',

  chartCaption: 'केवल दर्ज की गई सालाना कीमतें दिखाई गई हैं; वर्षों के बीच कोई रेखा नहीं खींची गई है।',
  chartLabel: (list) => `सालाना कीमतें: ${list}`,

  close: 'बंद करें',

  layout: {
    allBrands: 'सभी ब्रांड',
    breadcrumb: 'नेविगेशन पथ',
    inProduction: 'उत्पादन में',
    discontinued: 'उत्पादन बंद',
    uniqueOrCommission: 'अनूठा पीस या विशेष ऑर्डर',
    uniquePiece: 'अनूठा पीस',
    limitedEdition: 'सीमित संस्करण',
    listSeparator: ', ',
    lastChecked: (day) => `विवरण की अंतिम जाँच: ${day}`,
    yearlyPrices: 'सालाना कीमतें',
    photosOf: (title) => `${title} की फ़ोटो`,
    photo: 'फ़ोटो ',
    photoPosition: (at, total) => `${at}/${total}`,
    previousPhoto: 'पिछली फ़ोटो',
    nextPhoto: 'अगली फ़ोटो',
  },
}
