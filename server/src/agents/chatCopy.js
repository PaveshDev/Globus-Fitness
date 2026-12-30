import { bank } from './config.js'

const copy = {
  en: {
    clarify: 'What would you like help with? You can ask about opening hours, your membership, payments, meals or training.',
    voiceLimit: 'The voice note limit has been reached. Type your question here and I can still help.',
    voiceUnavailable: 'I couldn’t access the audio service. Please type your question here or try again later.',
    voiceRetry: 'I couldn’t process that voice note. Please type your question or try a clear recording of up to 60 seconds later.',
    voiceCommand: 'No changes made. Please type the plan number, START or STOP to confirm your choice.',
    hello: 'Hi', greeting: 'Welcome to Globus Fitness Club! How can we help you today?',
    thanks: 'You’re welcome! Have a great workout. 💪',
    hours: 'Opening hours', location: 'Find us', equipment: 'Our equipment',
    gear: 'Train with free weights, strength machines and cardio equipment.',
    help: 'Please contact the gym team for help with this question.',
    menu: 'Renewal plans', choose: 'Reply with the number of the plan you’d like.',
    upload: 'Please upload your receipt on the Payments page. This chat cannot open attachments.',
    resend: 'Please select a renewal plan first, then send your receipt again.',
    plans: ['Admission fee', 'Monthly membership', '3-month membership', '6-month membership', 'Annual membership'],
    bank: 'Bank transfer details', holder: 'Account holder', number: 'Account number',
    receipt: 'After payment, reply with a photo or PDF of your receipt.',
    membership: 'Your membership', payment: 'Payment status', registration: 'Your registration',
    lastPaid: 'Last confirmed payment', renewal: 'Your renewal', admission: 'Admission',
  },
  si: {
    clarify: 'ඔබ අහන්නේ ජිම් වේලාවන්, සාමාජිකත්වය, ගෙවීම්, ආහාර හෝ ව්‍යායාම ගැනද?',
    voiceLimit: 'හඬ පණිවිඩ සීමාවට ළඟා වී ඇත. ඔබේ ප්‍රශ්නය මෙහි ටයිප් කරන්න.',
    voiceUnavailable: 'හඬ සේවාව දැනට ලබාගත නොහැක. කරුණාකර ප්‍රශ්නය ලියන්න හෝ පසුව උත්සාහ කරන්න.',
    voiceRetry: 'හඬ පණිවිඩය හඳුනාගත නොහැකි විය. කරුණාකර ප්‍රශ්නය ලියන්න හෝ පසුව තත්පර 60ක් දක්වා පැහැදිලි හඬ පණිවිඩයක් එවන්න.',
    voiceCommand: 'කිසිවක් වෙනස් කළේ නැහැ. තහවුරු කිරීමට සැලසුම් අංකය, START හෝ STOP ටයිප් කරන්න.',
    hello: 'ආයුබෝවන්', greeting: 'Globus Fitness Club වෙත සාදරයෙන් පිළිගනිමු! අපෙන් ඔබට අවශ්‍ය සහාය කුමක්ද?',
    thanks: 'ඔබට උදව් කරන්න ලැබීම සතුටක්! 💪',
    hours: 'විවෘත වේලාවන්', location: 'අපගේ ලිපිනය', equipment: 'ව්‍යායාම උපකරණ',
    gear: 'බර ඉසිලීමේ උපකරණ, ශක්ති පුහුණු යන්ත්‍ර සහ කාඩියෝ උපකරණ තිබෙනවා.',
    help: 'මේ ගැන වැඩිදුර සහාය සඳහා අපගේ කාර්ය මණ්ඩලය අමතන්න.',
    menu: 'සාමාජිකත්වය අලුත් කිරීමේ සැලසුම්', choose: 'ඔබ කැමති සැලසුමේ අංකය එවන්න.',
    upload: 'මෙහි ගොනු විවෘත කළ නොහැක. ගෙවීම් පිටුවට රිසිට්පත උඩුගත කරන්න.',
    resend: 'පළමුව සැලසුමක් තෝරා ඉන්පසු රිසිට්පත නැවත එවන්න.',
    plans: ['ඇතුළත් වීමේ ගාස්තුව', 'මාසික සාමාජිකත්වය', 'මාස 3', 'මාස 6', 'වාර්ෂික සාමාජිකත්වය'],
    bank: 'බැංකු ගිණුම් විස්තර', holder: 'ගිණුම් හිමියා', number: 'ගිණුම් අංකය',
    receipt: 'ගෙවීමෙන් පසු රිසිට්පතේ ඡායාරූපයක් හෝ PDF ගොනුවක් මෙහි එවන්න.',
    membership: 'ඔබේ සාමාජිකත්වය', payment: 'ගෙවීමේ තත්ත්වය', registration: 'ඔබේ ලියාපදිංචිය',
    lastPaid: 'අවසන් වරට තහවුරු කළ ගෙවීම', renewal: 'සාමාජිකත්වය අලුත් කිරීම', admission: 'ඇතුළත් වීම',
  },
  ta: {
    clarify: 'எதைப் பற்றி கேட்கிறீர்கள்? ஜிம் நேரம், உறுப்பினர் விவரம், கட்டணம், உணவு அல்லது உடற்பயிற்சி பற்றி கேட்கலாம்.',
    voiceLimit: 'குரல் செய்தி வரம்பை எட்டிவிட்டோம். கேள்வியை இங்கே தட்டச்சு செய்யுங்கள்.',
    voiceUnavailable: 'இப்போது குரல் சேவையை அணுக முடியவில்லை. கேள்வியை இங்கே தட்டச்சு செய்யுங்கள் அல்லது பிறகு முயற்சிக்கவும்.',
    voiceRetry: 'குரல் செய்தியைப் புரிந்துகொள்ள முடியவில்லை. கேள்வியைத் தட்டச்சு செய்யுங்கள் அல்லது பிறகு 60 வினாடிகளுக்குள் தெளிவாகப் பதிவு செய்து அனுப்புங்கள்.',
    voiceCommand: 'மாற்றம் செய்யப்படவில்லை. உறுதிப்படுத்த திட்ட எண்ணை அல்லது START, STOP ஆகியவற்றில் ஒன்றைத் தட்டச்சு செய்யுங்கள்.',
    hello: 'வணக்கம்', greeting: 'Globus Fitness Club உங்களை வரவேற்கிறது! உங்களுக்கு என்ன உதவி வேண்டும்?',
    thanks: 'உங்களுக்கு உதவியதில் மகிழ்ச்சி! 💪',
    hours: 'திறந்திருக்கும் நேரம்', location: 'எங்கள் முகவரி', equipment: 'உடற்பயிற்சிக் கருவிகள்',
    gear: 'எடைப் பயிற்சிக்கான கருவிகள், வலிமைப் பயிற்சி இயந்திரங்கள் மற்றும் கார்டியோ கருவிகள் உள்ளன.',
    help: 'இந்தக் கேள்விக்கு உதவி பெற எங்கள் குழுவைத் தொடர்பு கொள்ளுங்கள்.',
    menu: 'புதுப்பிப்புத் திட்டங்கள்', choose: 'நீங்கள் விரும்பும் திட்டத்தின் எண்ணைப் பதிலாக அனுப்புங்கள்.',
    upload: 'இங்கு கோப்புகளைத் திறக்க முடியாது. கட்டணப் பக்கத்தில் ரசீதைப் பதிவேற்றுங்கள்.',
    resend: 'முதலில் ஒரு திட்டத்தைத் தேர்ந்தெடுத்து, பிறகு ரசீதை மீண்டும் அனுப்புங்கள்.',
    plans: ['சேர்க்கைக் கட்டணம்', 'ஒரு மாத உறுப்பினர் திட்டம்', '3 மாதத் திட்டம்', '6 மாதத் திட்டம்', 'ஆண்டுத் திட்டம்'],
    bank: 'வங்கிக் கணக்கு விவரங்கள்', holder: 'கணக்கு வைத்திருப்பவர்', number: 'கணக்கு எண்',
    receipt: 'பணம் செலுத்திய பிறகு ரசீதைப் புகைப்படமாக அல்லது PDF கோப்பாக இங்கே அனுப்புங்கள்.',
    membership: 'உங்கள் உறுப்பினர் விவரங்கள்', payment: 'கட்டண நிலை', registration: 'உங்கள் பதிவு',
    lastPaid: 'கடைசியாக உறுதி செய்யப்பட்ட கட்டணம்', renewal: 'உறுப்பினர் புதுப்பிப்பு', admission: 'சேர்க்கை',
  },
  singlish: {
    clarify: 'Oya ahanne gym welaawa, membership, payment, kaama ho workout gana da?',
    voiceLimit: 'Voice note limit eka iwara wela. Prashnaya methana type karanna.',
    voiceUnavailable: 'Voice service eka dan wada naha. Prashnaya type karanna nathnam passe try karanna.',
    voiceRetry: 'Voice note eka therune naha. Prashnaya type karanna, nathnam passe seconds 60 athulatha pahadili voice note ekak ewanna.',
    voiceCommand: 'Kisima wenasak kale naha. Confirm karanna plan number eka, START ho STOP type karanna.',
    hello: 'Ayubowan', greeting: 'Globus Fitness Club ekata oyawa piligannawa! Apita kohomada udaw karanna puluwan?',
    thanks: 'Oyawa help karanna labuna eka sathutak! 💪',
    hours: 'Gym eka arala thiyena welaawa', location: 'Ape lipinaya', equipment: 'Ape equipment',
    gear: 'Free weights, strength machines saha cardio equipment thiyenawa.',
    help: 'Me gana udaw ganna ape gym team ekata katha karanna.',
    menu: 'Renew karanna puluwan plans', choose: 'Oya kamathi plan eke ankaya reply karanna.',
    upload: 'Me chat eke files open karanna baha. Payments page ekata receipt eka upload karanna.',
    resend: 'Issella plan ekak thorala receipt eka aye ewanna.',
    plans: ['Admission gaasthuwa', 'Maasayaka plan eka', 'Maasa 3', 'Maasa 6', 'Awuruddaka plan eka'],
    bank: 'Bank wisthara', holder: 'Ginum himiya', number: 'Ginum ankaya',
    receipt: 'Gewwata passe receipt eke photo ekak hari PDF ekak hari methanata ewanna.',
    membership: 'Oyage membership eka', payment: 'Payment eke thathwaya', registration: 'Oyage registration eka',
    lastPaid: 'Anthimata confirm una payment eka', renewal: 'Membership eka renew karanna', admission: 'Admission eka',
  },
}

export const wordsFor = language => copy[language] || copy.en
export function planName(plan, language) {
  const index = ['admission', 'monthly', 'quarterly', 'half-year', 'annual'].indexOf(plan.id)
  return language === 'en' ? plan.title : wordsFor(language).plans[index] || plan.title
}
export function bankBlock(language) {
  const w = wordsFor(language)
  if (!bank) return w.help
  return ['🏦 *' + w.bank + '*', bank.bankName, w.holder + ' · ' + bank.accountName,
    w.number + ' · ' + bank.accountNumber, bank.branch, bank.accountType].filter(Boolean).join('\n')
}
export function languageOf(text) {
  if (/\b(?:na+la[iy]?k+[iu]|pan+n?[ru]\w*|sollu\w*|thaangala[nm]?|thangala[nm]?|thaanga|tharunga|kudunga|kodunga|venum|ondu|ondru|onnu|eppo|epp[oau]thu|ethana|enna|irukka|iruku|irukkum|neram|mooduvanga|naalaiku|iniku|evlo|evvalavu|ennoda|mudiyum|thirakkum|enga irukku)\b/i.test(text)) return 'ta'
  if (/\b(?:ada|heta|dan|wahala|wahanne|arinne|keeyata|kiyata|irida|senasurada|koheda|thiyenne)\b/i.test(text)) return 'singlish'
  if (/[\u0d80-\u0dff]/.test(text)) return 'si'
  if (/[\u0b80-\u0bff]/.test(text)) return 'ta'
  if (/\b(?:dawas\w*|mage|mata|mama|eka|eke|kiyada|keeyada|kiyak|kiyala|wela+wa|kohomada|thiyena\w*|kawadada|kawadda|arala|ayubowan|sthuthi|istuti|gewanna|register una|iwara|wenne|balanna|puluwan)\b/i.test(text)) return 'singlish'
  return 'en'
}
