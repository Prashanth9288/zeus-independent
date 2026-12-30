// DRAFT translation — must be reviewed by counsel (AP-25) before this language is switched on.
// B-6.11 (PRD PUB-16): the legal lines in Hindi, written 30 Dec 2026 from the English in ../wording.ts. Brand names
// (WhatsApp) and numbers stay as they are. Until counsel has approved them in writing, LEGAL_REVIEW in ./index.ts says
// 'draft', and tests/unit/page-blocks/languages.test.tsx fails if Hindi is switched on (src/lib/seo/languages.ts)
// before that.
import type { LegalStrings } from './index'

export const hi: LegalStrings = {
  estimateDisclaimer:
    'अनुमान केवल मार्गदर्शन के लिए हैं और सार्वजनिक रूप से उपलब्ध बिक्री व लिस्टिंग पर आधारित हैं। ये कोई प्रस्ताव, मूल्यांकन या बिक्री मूल्य नहीं हैं।',
  writtenQuoteLine: 'अंतिम कीमत WhatsApp पर लिखित कोटेशन में दी जाती है।',
  dutiesNotice: 'खरीदार अपने देश में लगने वाले किसी भी आयात शुल्क और कर का भुगतान स्वयं करते हैं।',
  dealerNotice: 'जब तक हम ऐसा न कहें, हम इस ब्रांड के अधिकृत डीलर नहीं हैं।',
  trustPromises: [
    'हम हर घड़ी को भेजने से पहले उसकी प्रामाणिकता की जाँच करते हैं। यदि आप डिलीवरी के 7 दिनों के भीतर कोई संदेह बताते हैं और हमारी शर्तों के अनुसार यह साबित होता है कि घड़ी असली नहीं है, तो हम आपके द्वारा चुकाई गई पूरी कीमत वापस कर देते हैं।',
    'यदि आपकी घड़ी क्षतिग्रस्त हालत में पहुँचती है, तो डिलीवरी के 24 घंटों के भीतर हमें बताएँ। यदि हम आपका दावा स्वीकार करते हैं, तो हम घड़ी बदल देते हैं या उसकी राशि वापस कर देते हैं।',
  ],
  retailPriceLabel: 'नई घड़ी के लिए ब्रांड की आधिकारिक सूची कीमत',
  undatedPrice: 'तारीख दर्ज नहीं है',
  unverifiedMarker: 'पुष्टि नहीं हुई',
  modelScopeLabel: 'इस मॉडल के सभी संस्करणों के लिए',
  aboutPrices: 'कीमतों के बारे में',
  photo: 'फ़ोटो: ',
  source: 'स्रोत',
  removePhoto: 'इसे हटाने के लिए हमसे कहें',
}
