// DRAFT translation — must be reviewed by counsel (AP-25) before this language is switched on.
// B-6.11 (PRD PUB-16): the legal lines in Arabic (written right to left), written 30 Dec 2026 from the English in
// ../wording.ts. Brand names (WhatsApp) and numbers stay as they are. Until counsel has approved them in writing,
// LEGAL_REVIEW in ./index.ts says 'draft', and tests/unit/page-blocks/languages.test.tsx fails if Arabic is switched on
// (src/lib/seo/languages.ts) before that.
import type { LegalStrings } from './index'

export const ar: LegalStrings = {
  estimateDisclaimer:
    'التقديرات للاسترشاد فقط، وهي مبنية على مبيعات وإعلانات بيع منشورة علنًا. وهي ليست عرضًا ولا تقييمًا ولا سعر بيع.',
  writtenQuoteLine: 'يُقدَّم السعر النهائي في عرض سعر مكتوب عبر WhatsApp.',
  dutiesNotice: 'يتحمّل المشترون أي رسوم استيراد وضرائب مستحقة في بلدهم.',
  // "موزّع معتمد" (authorised retailer), not "وكيل", which in the Gulf reads as the registered commercial agent.
  // Counsel (AP-25) may prefer to name both: 'لسنا وكيلًا أو موزّعًا معتمدًا لهذه العلامة التجارية ما لم نذكر خلاف ذلك.'
  dealerNotice: 'لسنا موزّعًا معتمدًا لهذه العلامة التجارية ما لم نذكر خلاف ذلك.',
  trustPromises: [
    'نتحقق من أن كل ساعة أصلية قبل إرسالها. إذا أبلغتنا بشكّ خلال 7 أيام من التسليم وثبت وفق شروطنا أن الساعة غير أصلية، نردّ إليك كامل الثمن الذي دفعته.',
    'إذا وصلتك الساعة تالفة، فأبلغنا خلال 24 ساعة من التسليم. وإذا وافقنا على مطالبتك، نستبدل الساعة أو نردّ إليك ثمنها.',
  ],
  retailPriceLabel: 'سعر القائمة الرسمي من العلامة التجارية لقطعة جديدة',
  undatedPrice: 'التاريخ غير مسجَّل',
  unverifiedMarker: 'غير موثَّق',
  modelScopeLabel: 'لهذا الطراز بجميع إصداراته',
  aboutPrices: 'عن الأسعار',
  photo: 'الصورة: ',
  source: 'المصدر',
  removePhoto: 'اطلب منا إزالتها',
}
