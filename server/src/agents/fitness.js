import { admissionStatus } from '../services/admissionService.js'
import { cfg, sandbox } from './config.js'

const nutrition = /\b(?:diets?|nutrition|meals?|food|eat(?:ing)?|breakfast|lunch|dinner|snacks?|protein|carbs?|macros?|calories?|vegetarian|vegan|kama|kaama|saapadu|sapadu|unavu)\b|ආහාර|කෑම|පෝෂණ|ප්‍රෝටීන්|உணவு|சாப்பிட|புரதம்|ட(?:ை)?யட்/i
const training = /\b(?:work[ -]?outs?|exercises?|fitness (?:tips?|advice|goals?|routine)|training (?:tips?|plans?|routine|splits?)|train(?:ing)? at home|strength|hypertrophy|cardio routine|recovery days?|sets? and reps?|reps|push[ -]?ups?|pull[ -]?ups?|squats?|deadlifts?|bench press|planks?|biceps|triceps|abs|leg day|chest day|stretch(?:es|ing)?|warm[ -]?up|supplements?|creatine|steroids?)\b|ව්‍යායාම|පුහුණු සැලැස්ම|உடற்?\s*பயிற்சி|பயிற்சி\s*திட்ட|(?:வ[ொோாெ]?|[ஒஓ])ர்(?:க்)?க்?[- ]*(?:அ)?வு?ட்/i
const goals = [
  ['lean bulk', /\blean[ -]?(?:bulk(?:ing)?|muscle|gains?)\b|லீன் பல்க்/i],
  ['fat loss', /\b(?:weight (?:loss|reduce|korai\w*)|los(?:e|ing) (?:\w+ ){0,3}(?:weight|fat|kg)|(?:burn|reduce|cut) (?:\w+ ){0,2}(?:fat|weight)|fat loss|belly fat|slim down|cutting|bara adu\w*|edai kurai\w*)\b|බර අඩු|මේදය|வெயிட்\s*லாஸ்|எடை குற|எடையை குற|கொழுப்பு/i],
  ['muscle gain', /\b(?:bulk(?:ing)?|weight gain|gain (?:\w+ ){0,2}(?:weight|mass|muscle)|build (?:\w+ ){0,2}muscle|muscle (?:gain|growth)|bara wadi\w*)\b|බර වැඩි|මාංශ පේශි|எடை அதிக|தசை/i],
]
const followUp = /^(?:and |what about |can you |make (?:it|that) |instead |more |i am |i'm |i prefer |i have )?(?:cheaper|budget|simpler|harder|easier|more|details|examples?|alternatives?|beginner|intermediate|advanced|at home|no equipment|dumbbells? only|no \w+|without \w+|[1-7] days?|vegetarian|vegan|சைவம்|විස්තර)(?=\s|[.!?,]|$)/i
const medical = /diabet|pregnan|breastfeed|kidney|allerg|injur|pain\b|medicat|eating disorder|anorex|bulimi|underweight|steroids?|starv|purging|crash diet|dehydrat|blood pressure|heart disease|(?:i am|i'm|age) (?:[1-9]|1[0-7])\b|\b1[0-7] (?:years?|yrs?) old|දියවැඩියා|ගර්භ|වේදනා|நீரிழிவு|கர்ப்ப|வலி|ஒவ்வாமை/i

const copy = {
  en: {
    meals: ['Breakfast', 'Lunch', 'Snack', 'Dinner'],
    swap: 'Budget tip',
    locked: 'Fitness coaching is available to active members after payment verification. Check your payment status in the member dashboard.',
    health: 'For safety, please consult a qualified healthcare professional or registered dietitian for this question. I can help with general fitness and meal ideas.',
    private: 'Please ask again with just your fitness goal and preferences. Leave out names, contact details and private health information.',
    busy: 'Fitness coaching is temporarily unavailable. Please try again later.',
  },
  ta: {
    meals: ['காலை உணவு', 'மதிய உணவு', 'சிற்றுண்டி', 'இரவு உணவு'],
    swap: 'செலவைக் குறைக்க',
    locked: 'கட்டணம் சரிபார்க்கப்பட்டு உறுப்பினர் காலம் செல்லுபடியாக இருந்தால் மட்டுமே உடற்பயிற்சி ஆலோசனை கிடைக்கும். உங்கள் கணக்கில் கட்டண நிலையைப் பார்க்கவும்.',
    health: 'பாதுகாப்புக்காக இந்தக் கேள்விக்கு மருத்துவர் அல்லது பதிவுசெய்யப்பட்ட உணவியல் நிபுணரை அணுகவும்.',
    private: 'பெயர், தொடர்பு விவரங்கள், மருத்துவத் தகவல்களைத் தவிர்த்து உங்கள் இலக்கையும் விருப்பங்களையும் மட்டும் அனுப்புங்கள்.',
    busy: 'இப்போது உடற்பயிற்சி ஆலோசனை கிடைக்கவில்லை. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.',
  },
  si: {
    meals: ['උදෑසන ආහාරය', 'දවල් ආහාරය', 'කෙටි ආහාරය', 'රාත්‍රී ආහාරය'],
    swap: 'වියදම අඩු කරගන්න',
    locked: 'ගෙවීම තහවුරු කළ සක්‍රිය සාමාජිකයන්ට පමණක් පුහුණු උපදෙස් ලැබේ. ඔබේ ගිණුමේ ගෙවීම් තත්ත්වය බලන්න.',
    health: 'ආරක්ෂාව සඳහා මේ ගැන වෛද්‍යවරයකු හෝ ලියාපදිංචි පෝෂණවේදියකු හමුවන්න.',
    private: 'නම, දුරකථන අංකය සහ සෞඛ්‍ය තොරතුරු නැතිව ඔබේ ඉලක්කය සහ කැමැත්ත පමණක් එවන්න.',
    busy: 'දැනට පුහුණු උපදෙස් ලබා දිය නොහැක. පසුව නැවත උත්සාහ කරන්න.',
  },
  singlish: {
    meals: ['Ude kaama', 'Dawal kaama', 'Snack', 'Raa kaama'],
    swap: 'Wiyadama adu karaganna',
    locked: 'Fitness advice ganna payment eka verify wela membership eka active wenna ona. Dashboard eken payment status eka balanna.',
    health: 'Arakshawa nisa me gana doctor kenekgen hari registered dietitian kenekgen hari ahanna.',
    private: 'Nama, phone number saha medical details nathuwa oyage goal eka saha kamathi dewal witharak ewanna.',
    busy: 'Dan fitness advice denna baha. Tikakin aye try karanna.',
  },
}

export function fitnessQuestion(text, previous) {
  if (/\b(?:membership (?:fees?|price|cost|plans?)|opening hours|when (?:do you|does the gym) (?:open|close)|day pass (?:fee|price))\b/i.test(text)) return false
  return nutrition.test(text) || training.test(text) || goals.some(([, pattern]) => pattern.test(text)) ||
    /\b(?:leanbulk|weightloss|weightgain|fatloss|workoutplan|bodybuilding|body recomposition|endurance|mobility|flexibility|progressive overload|yoga|hydration|stretching|aerobic|calisthenics|strength training|rest days?|gym routine|muscle recovery|body fat|dietplan|saapidanum|udarpayirchi)\b/i.test(text) ||
    (previous?.intent === 'fitness' && (followUp.test(text) || medical.test(text)))
}

// Keep common imported suggestions out of the menu even when the model
// overlooks the local-food instructions. Avoid introducing animal products.
function localMeal(text) {
  return text
    .replace(/\b(?:quinoa|couscous|wild rice)\b/gi, 'rice')
    .replace(/\b(?:kale|broccoli)\b/gi, 'local greens')
    .replace(/\b(?:bell peppers?|zucchini)\b/gi, 'pumpkin')
    .replace(/\b(?:blueberries|raspberries|strawberries)\b/gi, 'seasonal fruit')
    .replace(/கினோவா|குவினோவா/g, 'சோறு')
    .replace(/කිනෝවා|ක්විනෝවා/g, 'බත්')
}

export async function coachingAllowed(client, member) {
  if (!member?.userId || member.sandbox !== sandbox || !member.optedAt || member.stoppedAt ||
      member.phase === 'SUSPICIOUS_REVIEW') return false
  if (member.complimentarySince) return (await admissionStatus(member.userId, client)).status === 'COMPLIMENTARY'
  if (!member.expiry || member.expiry <= new Date()) return false
  return (await admissionStatus(member.userId, client)).status === 'APPROVED'
}

// Carry only bounded preferences across turns. Never give the model database
// records, chat transcripts, phone numbers, member names or payment details.
function preferences(text, previous) {
  const prior = previous?.intent === 'fitness' ? previous.preferences : null
  const newGoal = goals.find(([, pattern]) => pattern.test(text))?.[0]
  const goal = newGoal || prior?.goal
  const mealPlan = /\b(?:diet|meal|food|eating)[ -]?(?:plans?|charts?|schedules?|menus?)\b|^diet[!.? ]*$|what (?:can|should) i eat (?:in|for) a day|உணவு(?:த்)?\s*திட்ட|ட(?:ை)?யட்\s*(?:plan|ப[ி்]?[ளல][ாே]ன்)|ආහාර සැලැස්ම/i.test(text) ||
    Boolean(prior?.mealPlan && !training.test(text) && !newGoal && !/\b(?:tips|why|how much)\b/i.test(text))
  const topic = nutrition.test(text) ? 'nutrition' : training.test(text) ? 'exercise' : prior?.topic
  const workoutPlan = training.test(text) && /plan|routine|split|schedule|ப[ி்]?[ளல][ாே]ன்|திட்ட|සැලැස්ම/i.test(text)
  const food = /\bnon[- ]?veg(?:etarian)?\b/i.test(text) ? 'mixed' : /\bvegan\b/i.test(text) ? 'vegan'
    : /\bvegetarian\b|சைவம்|නිර්මාංශ/i.test(text) ? 'vegetarian' : prior?.food
  const level = text.match(/\b(beginner|intermediate|advanced)\b/i)?.[0].toLowerCase() || prior?.level
  const equipment = text.match(/\b(no equipment|dumbbells? only|at home|at the gym)\b/i)?.[0].toLowerCase() || prior?.equipment
  return { goal, topic, food, level, equipment, mealPlan, ...(workoutPlan && { workoutPlan }) }
}

export async function coachingReply(client, model, member, text, language, previous) {
  const words = copy[language] || copy.en
  if (!await coachingAllowed(client, member)) return { body: words.locked }
  if (medical.test(text)) return { body: words.health }
  if (!cfg.AI_PRIVACY_REVIEWED) return { body: words.busy }
  let budgetLkr
  const question = text
    .replace(/\b(?:rs\.?|lkr)\s*(\d{2,4})\b|\b(\d{2,4})\s*(?:rs|lkr|rupees)\b/gi, (_, prefix, suffix) => {
      budgetLkr = Number(prefix || suffix)
      return '[budgetLkr]'
    })
    .replace(/\b\d{1,3}(?:\.\d+)?\s*(?:kg|kgs|kilograms?|lbs?|pounds?|cm|centimetres?)\b/gi, '[measurement omitted]')
    .replace(/\b([1-7])\s*(days?|sessions?|times?|meals?)\b/gi,
      (_, count, unit) => ['','one','two','three','four','five','six','seven'][count] + ' ' + unit)
  if (/[\d@]|\[redacted\]|https?:|password|my name|contact|account|\b(?:nic|pin|token|secret|phone)\b/i.test(question) ||
      member.user.name.toLowerCase().split(/\s+/).some(word => word.length >= 3 && question.toLowerCase().includes(word)))
    return { body: words.private }
  const prefs = preferences(text, previous)
  if (budgetLkr) prefs.budgetLkr = budgetLkr
  const result = await model.coach(question, language, prefs)
  if (!result) return { body: words.busy }
  if (result.kind === 'refer') return { body: words.health }
  if (result.kind !== 'advice') return { body: words.private }
  let content
  if (prefs.mealPlan) {
    const items = [result.breakfast, result.lunch, result.snack, result.dinner]
    if (!items[0] || !items[1] || !items[3]) return { body: words.busy }
    content = items.map((meal, index) => meal && '*' + words.meals[index] + '*\n' + localMeal(meal)).filter(Boolean).join('\n\n')
    if (result.swap) content += '\n\n*' + words.swap + '*\n' + result.swap
  } else {
    if (!result.tips?.length) return { body: words.busy }
    content = result.tips.filter(Boolean).map(tip => '• ' + tip).join('\n')
  }
  const body = [result.title && '*' + result.title + '*', content, result.followUp].filter(Boolean).join('\n\n')
  if (/https?:|www\.|@|\d{5}|\d+\s*(?:kcal|calories|kg\b|lbs?\b|mg\b|mcg\b|g\s*(?:protein|per kg|\/kg))/i.test(body)) return { body: words.health }
  return { body, preferences: prefs, generated: true }
}
