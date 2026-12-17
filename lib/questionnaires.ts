import { specialtyTemplate, type SpecialtyTemplateId } from './specialty-templates.ts';
// General patient-reported intake; no diagnostic scoring or treatment advice.
export const QUESTIONNAIRE_VERSION = 'general-intake-1';
export const questionnaireSections = [
  { title: ['Visit and health history', 'Visita e historial médico', 'Consulta e histórico de saúde', 'Цель визита и история здоровья', 'Vizit ak istwa sante'], keys: ['visitGoals', 'conditions', 'surgeries'] },
  { title: ['Medications, allergies and family history', 'Medicamentos, alergias e historial familiar', 'Medicamentos, alergias e histórico familiar', 'Лекарства, аллергии и семейный анамнез', 'Medikaman, alèji ak istwa fanmi'], keys: ['medications', 'allergies', 'familyHistory'] },
  { title: ['Daily habits, contact and support', 'Hábitos, contacto y apoyo', 'Hábitos, contato e apoio', 'Образ жизни, контакты и помощь', 'Abitid, kontak ak sipò'], keys: ['habits', 'emergencyContact', 'accessibility'] },
] as const;
export const questionnaireFields = {
  visitGoals: ['What brings you in, and what would you like to discuss?', '¿Cuál es el motivo de su visita y qué desea comentar?', 'Qual é o motivo da consulta e o que deseja conversar?', 'С чем связан визит и что вы хотите обсудить?', 'Poukisa ou vin konsilte, epi kisa ou vle diskite?'],
  conditions: ['List your current or past medical conditions.', 'Indique sus enfermedades actuales o anteriores.', 'Liste suas condições de saúde atuais ou anteriores.', 'Перечислите текущие и перенесённые заболевания.', 'Site pwoblèm sante ou genyen oswa ou te genyen.'],
  surgeries: ['List surgeries or hospital stays, with approximate dates.', 'Indique cirugías u hospitalizaciones y fechas aproximadas.', 'Liste cirurgias ou internações e datas aproximadas.', 'Перечислите операции и госпитализации с примерными датами.', 'Site operasyon oswa entène lopital, ak dat apeprè.'],
  medications: ['List medicines and supplements, including dose if known.', 'Indique medicamentos y suplementos, con dosis si la conoce.', 'Liste medicamentos e suplementos, com dose se souber.', 'Перечислите лекарства и добавки, по возможности с дозировкой.', 'Site medikaman ak sipleman, ak dòz si ou konnen li.'],
  allergies: ['List medication or other allergies and the reaction.', 'Indique alergias a medicamentos u otras sustancias y la reacción.', 'Liste alergias a medicamentos ou outras substâncias e a reação.', 'Перечислите аллергии на лекарства или другие вещества и реакции.', 'Site alèji ak medikaman oswa lòt bagay, ak reyaksyon yo.'],
  familyHistory: ['List relevant family health history and your relationship.', 'Indique antecedentes médicos familiares relevantes y parentesco.', 'Liste histórico de saúde familiar relevante e parentesco.', 'Укажите значимые заболевания в семье и степень родства.', 'Site pwoblèm sante nan fanmi an ak relasyon fanmi an.'],
  habits: ['Describe tobacco, alcohol or other substance use, and activity habits.', 'Describa uso de tabaco, alcohol u otras sustancias y actividad física.', 'Descreva uso de tabaco, álcool ou outras substâncias e atividade física.', 'Опишите употребление табака, алкоголя или других веществ и физическую активность.', 'Dekri itilizasyon tabak, alkòl oswa lòt sibstans, ak aktivite fizik.'],
  emergencyContact: ['Emergency contact: name, relationship and phone, if you wish to provide one.', 'Contacto de emergencia: nombre, parentesco y teléfono, si desea indicarlo.', 'Contato de emergência: nome, parentesco e telefone, se desejar informar.', 'Контакт на случай экстренной ситуации: имя, родство и телефон, по желанию.', 'Kontak ijans: non, relasyon ak telefòn, si ou vle bay youn.'],
  accessibility: ['Do you need an interpreter, mobility support or other accommodations?', '¿Necesita intérprete, ayuda de movilidad u otras adaptaciones?', 'Precisa de intérprete, apoio de mobilidade ou outras adaptações?', 'Нужен ли вам переводчик, помощь с передвижением или другие условия?', 'Èske ou bezwen entèprèt, èd pou deplase oswa lòt sipò?'],
} as const;
export type QuestionnaireKey = keyof typeof questionnaireFields;
// Veterinary practices use the same nine answers, asked about the pet, under their own form version.
export const VET_QUESTIONNAIRE_VERSION = 'veterinary-intake-1';
export const questionnaireVersions = [QUESTIONNAIRE_VERSION, VET_QUESTIONNAIRE_VERSION] as const;
export type QuestionnaireVersion = typeof questionnaireVersions[number];
export const vetSectionTitles = [
  ['Visit and health history', 'Visita e historial de salud', 'Consulta e histórico de saúde', 'Цель визита и история здоровья', 'Vizit ak istwa sante'],
  ['Medicines, prevention and allergies', 'Medicamentos, prevención y alergias', 'Medicamentos, prevenção e alergias', 'Лекарства, профилактика и аллергии', 'Medikaman, prevansyon ak alèji'],
  ['Daily life, contact and handling', 'Vida diaria, contacto y manejo', 'Rotina, contato e manejo', 'Образ жизни, контакты и обращение', 'Lavi chak jou, kontak ak jan pou manyen li'],
] as const;
export const vetQuestionnaireFields: Record<QuestionnaireKey, readonly string[]> = {
  visitGoals: ['What brings your pet in, and what would you like to discuss?', '¿Por qué trae a su mascota y qué desea comentar?', 'Qual é o motivo da consulta do seu animal e o que deseja conversar?', 'С чем связан визит питомца и что вы хотите обсудить?', 'Poukisa ou mennen bèt ou, epi kisa ou vle diskite?'],
  conditions: ['List your pet’s current or past health problems.', 'Indique problemas de salud actuales o anteriores de su mascota.', 'Liste problemas de saúde atuais ou anteriores do seu animal.', 'Перечислите текущие и прошлые проблемы со здоровьем питомца.', 'Site pwoblèm sante bèt ou genyen oswa te genyen.'],
  surgeries: ['List surgeries (including spay or neuter) or hospital stays, with approximate dates.', 'Indique cirugías (incluida esterilización) u hospitalizaciones y fechas aproximadas.', 'Liste cirurgias (incluindo castração) ou internações e datas aproximadas.', 'Перечислите операции (включая стерилизацию) и госпитализации с примерными датами.', 'Site operasyon (tankou esterilizasyon) oswa entène, ak dat apeprè.'],
  medications: ['List medicines, flea, tick and heartworm prevention, and supplements.', 'Indique medicamentos, prevención de pulgas, garrapatas y gusano del corazón, y suplementos.', 'Liste medicamentos, prevenção de pulgas, carrapatos e dirofilariose, e suplementos.', 'Перечислите лекарства, средства от блох, клещей и дирофиляриоза, добавки.', 'Site medikaman, prevansyon pis, tik ak vè kè, ak sipleman.'],
  allergies: ['List allergies or reactions to medicines, vaccines or foods.', 'Indique alergias o reacciones a medicamentos, vacunas o alimentos.', 'Liste alergias ou reações a medicamentos, vacinas ou alimentos.', 'Перечислите аллергии или реакции на лекарства, прививки или корм.', 'Site alèji oswa reyaksyon ak medikaman, vaksen oswa manje.'],
  familyHistory: ['When and where were your pet’s last vaccines?', '¿Cuándo y dónde recibió su mascota las últimas vacunas?', 'Quando e onde seu animal tomou as últimas vacinas?', 'Когда и где питомцу делали последние прививки?', 'Ki lè ak ki kote bèt ou te pran dènye vaksen li?'],
  habits: ['Describe diet, activity, and whether your pet lives indoors or outdoors.', 'Describa alimentación, actividad y si vive dentro o fuera de casa.', 'Descreva alimentação, atividade e se vive dentro ou fora de casa.', 'Опишите питание, активность и где живёт питомец: дома или на улице.', 'Dekri manje, aktivite, epi si bèt la viv anndan kay oswa deyò.'],
  emergencyContact: ['Second contact for your pet: name, relationship and phone, if you wish to provide one.', 'Segundo contacto para su mascota: nombre, relación y teléfono, si desea indicarlo.', 'Segundo contato para seu animal: nome, relação e telefone, se desejar informar.', 'Второй контакт по питомцу: имя, кем приходится и телефон, по желанию.', 'Dezyèm kontak pou bèt ou: non, relasyon ak telefòn, si ou vle bay youn.'],
  accessibility: ['Is your pet nervous, fearful or reactive at the vet? Anything that helps keep them calm?', '¿Su mascota se pone nerviosa, miedosa o reactiva en el veterinario? ¿Algo que la calme?', 'Seu animal fica nervoso, com medo ou reativo no veterinário? Algo que ajude a acalmá-lo?', 'Нервничает ли питомец, боится или проявляет агрессию у ветеринара? Что помогает его успокоить?', 'Èske bèt ou nève, pè oswa agresif kay veterinè? Èske gen yon bagay ki ede l kalm?'],
};
export const fieldLabels = (version: string) => version === VET_QUESTIONNAIRE_VERSION ? vetQuestionnaireFields : questionnaireFields as Record<QuestionnaireKey, readonly string[]>;
export const sectionTitle = (index: number, version: string): readonly string[] => version === VET_QUESTIONNAIRE_VERSION ? vetSectionTitles[index] : questionnaireSections[index].title;
export type QuestionnaireAnswers = Record<QuestionnaireKey, string>;
export const questionnaireKeys = Object.keys(questionnaireFields) as QuestionnaireKey[];
export const blankAnswers = (): QuestionnaireAnswers => Object.fromEntries(questionnaireKeys.map(key => [key, ''])) as QuestionnaireAnswers;
export const questionnaireCopy = {
  heading: ['Patient questionnaires', 'Cuestionarios del paciente', 'Questionários do paciente', 'Анкеты пациента', 'Kesyonè pasyan'],
  instructions: ['Complete each answer before signing. You may write “none,” “unsure,” or “prefer not to answer.” Use fictional details in this demo.', 'Complete cada respuesta antes de firmar. Puede escribir «ninguno», «no sé» o «prefiero no responder». Use datos ficticios en esta demostración.', 'Preencha cada resposta antes de assinar. Pode escrever “nenhum”, “não sei” ou “prefiro não responder”. Use dados fictícios nesta demonstração.', 'Заполните ответы перед подписью. Можно написать «нет», «не знаю» или «предпочитаю не отвечать». В демо используйте вымышленные данные.', 'Ranpli chak repons anvan ou siyen. Ou ka ekri “okenn”, “mwen pa sèten” oswa “mwen pito pa reponn”. Itilize enfòmasyon fiktif nan demonstrasyon sa a.'],
  // Same as instructions, without the demo's fictional-details note, for a hosted practice.
  instructionsLive: ['Complete each answer before signing. You may write “none,” “unsure,” or “prefer not to answer.”', 'Complete cada respuesta antes de firmar. Puede escribir «ninguno», «no sé» o «prefiero no responder».', 'Preencha cada resposta antes de assinar. Pode escrever “nenhum”, “não sei” ou “prefiro não responder”.', 'Заполните ответы перед подписью. Можно написать «нет», «не знаю» или «предпочитаю не отвечать».', 'Ranpli chak repons anvan ou siyen. Ou ka ekri “okenn”, “mwen pa sèten” oswa “mwen pito pa reponn”.'],
  attestation: ['My signature below confirms that I reviewed these questionnaires and that my answers are accurate to the best of my knowledge. I agree to submit them to the practice for review.', 'Mi firma confirma que revisé estos cuestionarios, que mis respuestas son correctas según mi conocimiento y que acepto enviarlas a la clínica para su revisión.', 'Minha assinatura confirma que revisei estes questionários, que as respostas estão corretas conforme meu conhecimento e que concordo em enviá-las à clínica para revisão.', 'Моя подпись подтверждает, что я проверил(а) анкеты, ответы верны насколько мне известно и я согласен(на) передать их клинике для рассмотрения.', 'Siyati mwen konfime mwen revize kesyonè sa yo, repons mwen yo kòrèk dapre sa mwen konnen, epi mwen dakò voye yo bay klinik la pou revizyon.'],
  error: ['Complete all questionnaire answers before signing; “none,” “unsure,” or “prefer not to answer” are accepted. Each answer may contain up to 600 characters.', 'Complete todas las respuestas antes de firmar; se acepta «ninguno», «no sé» o «prefiero no responder». Máximo 600 caracteres por respuesta.', 'Preencha todas as respostas antes de assinar; aceitamos “nenhum”, “não sei” ou “prefiro não responder”. Até 600 caracteres por resposta.', 'Заполните все ответы перед подписью; можно указать «нет», «не знаю» или «предпочитаю не отвечать». До 600 символов на ответ.', 'Ranpli tout repons anvan ou siyen; “okenn”, “mwen pa sèten” oswa “mwen pito pa reponn” aksepte. Jiska 600 karaktè pou chak repons.'],
  review: ['Review questionnaire answers', 'Revisar respuestas', 'Revisar respostas', 'Проверить ответы анкеты', 'Revize repons kesyonè yo'],
} as const;
export const questionnaireText = (values: readonly string[], language: string) => values[['en', 'es', 'pt', 'ru', 'ht'].indexOf(language)] ?? values[0];
export type SpecialtyAnswers = { template: SpecialtyTemplateId; answers: Record<string, string> };
export type Questionnaire = { version: QuestionnaireVersion; answers: QuestionnaireAnswers; specialty?: SpecialtyAnswers };
const answered = (value: unknown) => typeof value === 'string' && Boolean(value.trim()) && value.length <= 600;
// expectedTemplate: undefined when only reading a saved record; '' or a template ID when validating a new
// submission against the practice's current setup, so the specialty questions must match exactly.
export function readQuestionnaire(raw: unknown, expectedTemplate?: SpecialtyTemplateId | '', expectedVersion?: QuestionnaireVersion): Questionnaire | null {
  if (typeof raw !== 'string' || raw.length > 7000) return null;
  try {
    const data = JSON.parse(raw);
    if (!(questionnaireVersions as readonly string[]).includes(data?.version) || (expectedVersion && data.version !== expectedVersion) || !data.answers || typeof data.answers !== 'object' || Array.isArray(data.answers)) return null;
    if (Object.keys(data).some(key => !['version', 'answers', 'specialty'].includes(key)) || Object.keys(data.answers).length !== questionnaireKeys.length) return null;
    if (questionnaireKeys.some(key => !answered(data.answers[key]))) return null;
    const result: Questionnaire = { version: data.version, answers: Object.fromEntries(questionnaireKeys.map(key => [key, data.answers[key]])) as QuestionnaireAnswers };
    const template = data.specialty === undefined ? null : specialtyTemplate(data.specialty?.template);
    if (data.specialty !== undefined) {
      const s = data.specialty;
      if (!template || !s || typeof s !== 'object' || Object.keys(s).some(key => !['template', 'answers'].includes(key)) || !s.answers || typeof s.answers !== 'object' || Array.isArray(s.answers)) return null;
      if (Object.keys(s.answers).length !== template.questions.length || template.questions.some(q => !answered(s.answers[q.key]))) return null;
      result.specialty = { template: template.id, answers: Object.fromEntries(template.questions.map(q => [q.key, s.answers[q.key]])) };
    }
    if (expectedTemplate !== undefined && (template?.id ?? '') !== expectedTemplate) return null;
    return result;
  } catch { return null; }
}
export function draftAnswers(raw: string | undefined): QuestionnaireAnswers {
  try { const data = JSON.parse(raw || '{}'); return Object.fromEntries(questionnaireKeys.map(key => [key, typeof data.answers?.[key] === 'string' ? data.answers[key] : ''])) as QuestionnaireAnswers; } catch { return blankAnswers(); }
}
export function draftSpecialtyAnswers(raw: string | undefined, templateId: SpecialtyTemplateId | '' | undefined): Record<string, string> {
  const template = specialtyTemplate(templateId);
  if (!template) return {};
  let saved: Record<string, unknown> = {};
  try { const data = JSON.parse(raw || '{}'); if (data.specialty?.template === template.id) saved = data.specialty.answers ?? {}; } catch { /* start blank */ }
  return Object.fromEntries(template.questions.map(q => [q.key, typeof saved[q.key] === 'string' ? saved[q.key] as string : '']));
}
export const encodeQuestionnaire = (answers: Record<string, string>, specialty?: SpecialtyAnswers, version: QuestionnaireVersion = QUESTIONNAIRE_VERSION) => JSON.stringify(specialty ? { version, answers, specialty } : { version, answers });
