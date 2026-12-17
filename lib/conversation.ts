export type ConversationLanguage = "English" | "Español" | "Português" | "Русский" | "Kreyòl";

export type ConversationIntent =
  | "new-patient"
  | "existing-patient"
  | "schedule"
  | "reschedule"
  | "cancel"
  | "refill"
  | "referral"
  | "records"
  | "faq"
  | "track"
  | "human-handoff"
  | "back"
  | "reset"
  | "unknown";

export type ConversationExtraction = {
  intent: ConversationIntent;
  urgent: boolean;
  emergency: boolean;
  patientKind?: "new" | "existing";
  visitType?: "New patient visit" | "Sick visit" | "Annual physical" | "Follow-up visit";
  specialty?: "primary-care" | "cardiology" | "dermatology" | "orthopedics";
  insuranceProvider?: string;
  providerQuery?: string;
  medicationName?: string;
  pharmacyName?: string;
  contactPreference?: "Text message" | "Email" | "Phone call";
  correctionTarget?: "name" | "dob" | "phone" | "email" | "address" | "insurance" | "provider";
  confidence: "high" | "medium" | "low";
  matched: string[];
};

export function detectConversationLanguage(text: string, fallback: ConversationLanguage): ConversationLanguage {
  return /[А-Яа-яЁё]/u.test(text) ? "Русский" : fallback;
}

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
const has = (value: string, phrases: string[]) => phrases.some((phrase) => value.includes(fold(phrase)));
const capture = (value: string, patterns: RegExp[]) => {
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match?.[1]?.trim()) return match[1].trim().replace(/[.,!?]+$/, "");
  }
  return undefined;
};

const lexicon = {
  reset: ["start over", "restart", "reset", "empezar de nuevo", "reiniciar", "recomecar", "reiniciar", "начать сначала", "сбросить", "rekomanse"],
  back: ["go back", "previous", "back", "volver", "atras", "voltar", "назад", "tounen"],
  human: ["human", "person", "staff member", "front desk", "representative", "persona", "recepcion", "atendente", "pessoa", "оператор", "сотрудник", "человек", "moun", "reception"],
  newPatient: ["new patient", "first visit", "never been", "nuevo paciente", "primera visita", "novo paciente", "primeira consulta", "новый пациент", "впервые", "nouvo pasyan", "premye vizit"],
  existingPatient: ["existing patient", "current patient", "been there before", "paciente actual", "ya soy paciente", "paciente existente", "ja sou paciente", "существующий пациент", "уже пациент", "pasyan aktyel", "deja pasyan"],
  schedule: ["appointment", "schedule", "book", "make a visit", "cita", "programar", "consulta", "marcar", "записаться", "прием", "randevou", "pran randevou"],
  reschedule: ["reschedule", "change my appointment", "move my appointment", "reprogramar", "cambiar mi cita", "remarcar", "mudar minha consulta", "перенести", "изменить запись", "chanje randevou"],
  cancel: ["cancel", "cancelar", "отменить", "anile"],
  refill: ["refill", "renew prescription", "medication renewal", "renovar receta", "resurtir", "renovar receita", "renovacao", "продлить рецепт", "повторный рецепт", "renouvle preskripsyon"],
  referral: ["referral", "authorization", "referencia", "autorizacion", "encaminhamento", "autorizacao", "направление", "авторизация", "referans", "otorizasyon"],
  records: ["medical records", "record copy", "records request", "expediente medico", "historial medico", "prontuario", "registros medicos", "медицинские записи", "копия карты", "dosye medikal"],
  faq: ["office hours", "what should i bring", "practice question", "hours", "horario", "horarios", "что принести", "часы работы", "le biwo", "kisa pou pote"],
  track: ["track request", "request status", "where is my request", "estado de mi solicitud", "acompanhar solicitacao", "статус заявки", "swiv demann"],
  sick: ["sick visit", "i am sick", "not feeling well", "feel ill", "fever", "cough", "visita por enfermedad", "estoy enfermo", "consulta por doenca", "estou doente", "прием по болезни", "я заболел", "vizit malad", "mwen malad"],
  annual: ["annual physical", "annual exam", "checkup", "fisico anual", "chequeo", "exame anual", "check-up", "ежегодный осмотр", "диспансеризация", "egzamen anyel"],
  followup: ["follow up", "follow-up", "seguimiento", "acompanhamento", "повторный прием", "kontwol"],
  emergency: ["chest pain", "can't breathe", "cannot breathe", "severe bleeding", "unconscious", "stroke", "overdose", "dolor de pecho", "no puedo respirar", "sangrado severo", "dor no peito", "nao consigo respirar", "сильная боль в груди", "не могу дышать", "сильное кровотечение", "doulè nan pwatrin", "mwen pa ka respire"],
  urgent: ["urgent", "today", "as soon as possible", "same day", "urgente", "hoy", "hoje", "срочно", "сегодня", "ijan", "jodi a"],
} as const;

const specialtyTerms: Array<[ConversationExtraction["specialty"], string[]]> = [
  ["cardiology", ["cardiology", "cardiologist", "heart doctor", "cardiologia", "cardiologo", "кардиолог", "kadyolog"]],
  ["dermatology", ["dermatology", "dermatologist", "skin doctor", "dermatologia", "dermatologo", "дерматолог", "dèmatolog"]],
  ["orthopedics", ["orthopedics", "orthopedic", "bone doctor", "ortopedia", "ortopedista", "ортопед", "òtopedis"]],
  ["primary-care", ["primary care", "family doctor", "general doctor", "atencion primaria", "medico de familia", "clinico geral", "terapeuta", "терапевт", "dokte prensipal"]],
];

export function analyzeConversation(text: string, language: ConversationLanguage = "English", knownPayers: string[] = [], knownProviders: string[] = []): ConversationExtraction {
  const value = fold(text);
  const matched: string[] = [];
  const emergency = has(value, [...lexicon.emergency]);
  const urgent = emergency || has(value, [...lexicon.urgent]);
  let intent: ConversationIntent = "unknown";

  const test = (next: ConversationIntent, phrases: readonly string[]) => {
    if (!has(value, [...phrases])) return false;
    intent = next;
    matched.push(next);
    return true;
  };

  if (test("reset", lexicon.reset)) return { intent, urgent, emergency, confidence: "high", matched };
  if (test("back", lexicon.back)) return { intent, urgent, emergency, confidence: "high", matched };
  if (test("human-handoff", lexicon.human)) return { intent, urgent, emergency, confidence: "high", matched };
  if (!test("refill", lexicon.refill) && !test("referral", lexicon.referral) && !test("records", lexicon.records) && !test("reschedule", lexicon.reschedule) && !test("cancel", lexicon.cancel) && !test("track", lexicon.track) && !test("faq", lexicon.faq)) test("schedule", lexicon.schedule);

  const patientKind = has(value, [...lexicon.newPatient]) ? "new" : has(value, [...lexicon.existingPatient]) ? "existing" : undefined;
  if (patientKind) { matched.push(`${patientKind}-patient`); if (intent === "unknown") intent = patientKind === "new" ? "new-patient" : "existing-patient"; }
  const visitType = patientKind === "new" ? "New patient visit" : has(value, [...lexicon.sick]) ? "Sick visit" : has(value, [...lexicon.annual]) ? "Annual physical" : has(value, [...lexicon.followup]) ? "Follow-up visit" : undefined;
  if (visitType) matched.push(visitType);

  const specialty = specialtyTerms.find(([, terms]) => has(value, terms))?.[0];
  if (specialty) matched.push(specialty);

  const payerMatch = knownPayers.find((payer) => value.includes(fold(payer)));
  const capturedPayer = capture(text, [/(?:insurance|insured|coverage)\s+(?:is|with|through|by)\s+([^,.!?]+)/i, /(?:seguro|aseguradora)\s+(?:es|con)\s+([^,.!?]+)/i, /(?:plano|seguro)\s+(?:e|é|com)\s+([^,.!?]+)/i, /страхов(?:ка|ая)\s+(?:у меня\s+)?(?:это\s+)?([^,.!?]+)/i, /asirans(?: mwen)?\s+(?:se|ak)\s+([^,.!?]+)/i]);
  const insuranceProvider = payerMatch || capturedPayer;
  if (insuranceProvider) matched.push("insurance");

  const providerQuery = knownProviders.find((provider) => value.includes(fold(provider).replace(/^dr\.?\s+/, ""))) || capture(text, [/(?:see|with|doctor|dr\.?|provider)\s+([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?)/u]);
  if (providerQuery) matched.push("provider");

  const medicationName = matched.includes("refill") ? capture(text, [/(?:refill|renew(?: my)? prescription|prescription for)\s+(?:for\s+|of\s+)?([\p{L}\d-]+(?:\s+[\p{L}\d-]+){0,2})/iu, /(?:рецепт|preskripsyon)\s+(?:на|pou)\s+([\p{L}\d-]+)/iu]) : undefined;
  const pharmacyName = capture(text, [/(?:pharmacy|farmacia)\s+(?:is|at|es|e|é)\s+([^,.!?]+)/i, /аптек(?:а|е)\s+([^,.!?]+)/i]);
  const contactPreference = has(value, ["text me", "text message", "sms", "mensaje de texto", "mensagem", "смс", "текстовое сообщение"]) ? "Text message" : has(value, ["email me", "by email", "correo", "e-mail", "электронной почте", "imel"]) ? "Email" : has(value, ["call me", "phone call", "llamada", "ligacao", "позвоните", "apèl"]) ? "Phone call" : undefined;

  const correcting = has(value, ["wrong", "incorrect", "correct", "change", "update", "equivocado", "incorrecto", "cambiar", "errado", "alterar", "невер", "исправ", "поменять", "pa bon", "chanje"]);
  const correctionTarget = correcting ? has(value, ["phone", "telefono", "telefone", "телефон", "telefòn"]) ? "phone" : has(value, ["email", "correo", "почт", "imel"]) ? "email" : has(value, ["address", "direccion", "endereco", "адрес", "adrès"]) ? "address" : has(value, ["insurance", "seguro", "страхов", "asirans"]) ? "insurance" : has(value, ["doctor", "provider", "medico", "врач", "dokte"]) ? "provider" : has(value, ["birth", "dob", "nacimiento", "nascimento", "рожд", "nesans"]) ? "dob" : has(value, ["name", "nombre", "nome", "имя", "non"]) ? "name" : undefined : undefined;

  const confidence = emergency || intent !== "unknown" || patientKind || visitType || insuranceProvider || specialty || providerQuery ? matched.length > 1 ? "high" : "medium" : "low";
  return { intent, urgent, emergency, patientKind, visitType, specialty, insuranceProvider, providerQuery, medicationName, pharmacyName, contactPreference, correctionTarget, confidence, matched };
}

export function conversationFallback(language: ConversationLanguage) {
  return ({
    English: "I want to make sure I understood. You can tell me whether you’re a new or existing patient, what you need help with, or choose an option below.",
    Español: "Quiero asegurarme de haber entendido. Dígame si es paciente nuevo o actual y con qué necesita ayuda, o elija una opción abajo.",
    Português: "Quero ter certeza de que entendi. Diga se você é paciente novo ou atual e como posso ajudar, ou escolha uma opção abaixo.",
    Русский: "Я хочу убедиться, что правильно вас поняла. Скажите, вы новый или постоянный пациент и чем помочь, либо выберите вариант ниже.",
    Kreyòl: "Mwen vle asire mwen konprann. Di mwen si ou se yon nouvo pasyan oswa yon pasyan aktyèl, epi sa ou bezwen, oswa chwazi yon opsyon anba a.",
  } as const)[language];
}

