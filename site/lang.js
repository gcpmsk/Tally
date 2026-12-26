/** Hindi for menus, headings, buttons and column names. Names typed by the user are not touched. */
const HI = Object.fromEntries(`MASTERS=मास्टर|TRANSACTIONS=लेन-देन|REPORTS=रिपोर्ट|UTILITIES=औज़ार|Create Ledger=नया खाता|Create Stock Item=नया सामान|Chart of Accounts=खातों की सूची|Ledgers=खाते|Stock Items=सामान|Vouchers=वाउचर|Item Invoice=सामान का बिल|Stock & Order Vouchers=स्टॉक और ऑर्डर वाउचर|Payroll Voucher=वेतन वाउचर|Banking=बैंक|Day Book=रोज़नामचा|Balance Sheet=तुलन पत्र|Profit & Loss A/c=लाभ-हानि खाता|Trial Balance=तलपट|Stock Summary=स्टॉक सारांश|GST Reports=GST रिपोर्ट|Outstandings=बकाया|Display More Reports=और रिपोर्ट|Company Settings / Users=कंपनी सेटिंग / यूज़र|Dashboard=डैशबोर्ड|Account Books=खाता बही|Statements=विवरण|Inventory Books=स्टॉक बही|Exception Reports=अपवाद रिपोर्ट|Save=सेव करें|Delete=मिटाएँ|Edit=बदलें|Hatayein=हटाएँ|Add=जोड़ें|Print / PDF=प्रिंट / PDF|Tarikh=तारीख|Voucher=वाउचर|Party=पार्टी|Amount=रकम|Item=सामान|Qty=मात्रा|Rate=दर|Taxable=कर योग्य|Ledger=खाता|Group=समूह|Opening=शुरुआती|Closing=अंतिम|Narration=टिप्पणी|Company=कंपनी|Company ka naam=कंपनी का नाम|Address=पता|Phone=फ़ोन|Password badlein=पासवर्ड बदलें|Total=कुल`.split('|').map((p) => p.split('=')));

const SELECTOR = 'h2,h3,button,th,label>span,nav a,a.menu-item,summary';

export const language = () => localStorage.getItem('lang') || 'hinglish';
export function setLanguage(value) {
  localStorage.setItem('lang', value);
  location.reload();
}

function translate(root) {
  if (!(root instanceof Element)) return;
  for (const el of [root, ...root.querySelectorAll(SELECTOR)]) {
    if (!el.matches(SELECTOR)) continue;
    const hindi = HI[el.textContent.trim()];
    if (hindi) el.textContent = hindi;
  }
}

if (typeof MutationObserver !== 'undefined' && language() === 'hi') {
  document.documentElement.lang = 'hi';
  new MutationObserver((changes) => changes.forEach((c) => c.addedNodes.forEach(translate))).observe(document.body, { childList: true, subtree: true });
  translate(document.body);
}
