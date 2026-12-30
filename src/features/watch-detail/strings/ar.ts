// B-6.11 (PRD PUB-16): the watch page in Arabic (written right to left), written 30 Dec 2026 from ./en.ts. Brand names,
// references, currency codes and numbers stay as they are (Western digits). Arabic counts take the dual for two, a
// plural for three to ten and the singular from eleven on (count()).
import type { WatchStrings } from './index'

/** "N <thing>" with Arabic number agreement: one, two, three to ten, eleven and more. */
const count = (n: number, forms: { one: string; two: string; few: string; many: string }) => {
  if (n === 1) return forms.one
  if (n === 2) return forms.two
  const rest = n % 100
  return rest >= 3 && rest <= 10 ? `${n} ${forms.few}` : `${n} ${forms.many}`
}

export const ar: WatchStrings = {
  specs: {
    reference: 'الرقم المرجعي',
    case: 'العلبة',
    diameter: 'القطر',
    thickness: 'السُّمك',
    dial: 'الميناء',
    strap: 'الحزام أو السوار',
    movement: 'آلية الحركة',
    calibre: 'الكاليبر',
    powerReserve: 'احتياطي الطاقة',
    waterResistance: 'مقاومة الماء',
    complications: 'التعقيدات',
    edition: 'الإصدار',
    years: 'سنوات الإنتاج',
  },
  mm: (n) => `${n} مم`,
  yearsFromTo: (from, to) => `من ${from} إلى ${to}`,
  yearsSince: (from) => `منذ ${from}`,
  hours: (n) => count(n, { one: 'ساعة واحدة', two: 'ساعتان', few: 'ساعات', many: 'ساعة' }),
  metres: (n) => `${n} م`,
  limitedTo: (n) =>
    `إصدار محدود من ${count(n, { one: 'قطعة واحدة', two: 'قطعتين', few: 'قطع', many: 'قطعة' })}`,

  position: {
    above: 'سعر السوق أعلى من سعر التجزئة',
    around: 'سعر السوق قريب من سعر التجزئة',
    below: 'سعر السوق أقل من سعر التجزئة',
  },
  basis: {
    brand_list_price: 'سعر القائمة لدى العلامة التجارية',
    auction_results: 'نتائج المزادات',
    dealer_listings: 'إعلانات التجّار',
    mixed: 'مصادر متنوعة',
  },
  estimate: 'التقدير:',
  estimateRange: { lead: 'من ', between: ' إلى ', tail: '' },
  estimateFrom: { lead: 'ابتداءً من ', tail: '' },
  estimateUpTo: { lead: 'حتى ', tail: '' },
  basedOn: (basis, day) => `(استنادًا إلى ${basis}${day ? `، ${day}` : ''})`,
  sourceNumber: (n) => `المصدر ${n}`,

  months: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  comma: '، ',

  retailPrice: 'سعر التجزئة:',
  asOf: (day) => `كما في ${day}`,
  source: 'المصدر',

  underRetail: 'أقل من سعر التجزئة',
  seeInStore: (brand) => `اطّلع على ساعات ${brand} في متجرنا`,
  priceSection: 'السعر',
  detailsSection: 'التفاصيل',
  otherVersions: 'إصدارات أخرى من هذا الطراز',

  chartCaption: 'تُعرض الأسعار السنوية المسجَّلة فقط، ولا يُرسم شيء بين السنوات.',
  chartLabel: (list) => `الأسعار السنوية: ${list}`,

  close: 'إغلاق',

  layout: {
    allBrands: 'جميع العلامات التجارية',
    breadcrumb: 'مسار التنقل',
    inProduction: 'قيد الإنتاج',
    discontinued: 'متوقف إنتاجها',
    uniqueOrCommission: 'قطعة فريدة أو مصنوعة حسب الطلب',
    uniquePiece: 'قطعة فريدة',
    limitedEdition: 'إصدار محدود',
    listSeparator: '، ',
    lastChecked: (day) => `آخر تحقق من التفاصيل: ${day}`,
    yearlyPrices: 'الأسعار السنوية',
    photosOf: (title) => `صور ${title}`,
    photo: 'الصورة ',
    photoPosition: (at, total) => `${at} من ${total}`,
    previousPhoto: 'الصورة السابقة',
    nextPhoto: 'الصورة التالية',
  },
}
