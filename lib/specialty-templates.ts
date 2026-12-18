// Specialty starter setups: a repeatable starting point for a new practice in a given specialty.
// A template brings suggested scheduling services, specialty intake questions for appointment
// requests, and the setup checklist (what the practice provides, typical setup time).
// Booking hours are not part of a template: they come from each doctor's schedule in the linked EMR.
// Patient-reported questions only: no diagnostic scoring or treatment advice.
// Non-English question text is a working translation and should be reviewed by a native speaker.

import type { SchedulingConfig } from './scheduling.ts';

export const specialtyTemplateIds = ['concierge', 'primary-care', 'cardiology', 'dermatology', 'gastroenterology', 'dental', 'veterinary'] as const;
export type SpecialtyTemplateId = typeof specialtyTemplateIds[number];
type Text5 = readonly [string, string, string, string, string]; // en, es, pt, ru, ht

export type TemplateService = {
  key: string;
  name: string;
  // Insurance plans commonly require a referral for this visit type; staff can change it per practice.
  referralSuggested: boolean;
  // Lower-case words used to recognise a practice's existing EMR-mapped service as this one.
  match: string[];
};
export type TemplateQuestion = { key: string; text: Text5 };
export type SpecialtyTemplate = {
  id: SpecialtyTemplateId;
  label: string;
  specialtyName: string;
  sectionTitle: Text5;
  services: TemplateService[];
  questions: TemplateQuestion[];
  practiceProvides: string[];
  setupHours: string;
};

const commonProvides = [
  'Doctor list with each doctor’s EMR provider ID and whether they take new patients',
  'EMR appointment-type ID for each service you want patients to book',
  'Accepted insurance plans and whether self-pay is offered',
  'Front-desk phone number and any after-hours instructions',
];

export const specialtyTemplates: Record<SpecialtyTemplateId, SpecialtyTemplate> = {
  // Concierge and membership primary care (VC Concierge). Visits run longer than in a conventional practice, and
  // members expect same-day sick visits, telehealth and sometimes house calls. Membership and hybrid billing are set
  // with the Billing practice setting; the template covers services, questions and setup.
  concierge: {
    id: 'concierge', label: 'Membership primary care (concierge, hybrid or direct primary care)', specialtyName: 'Internal Medicine', setupHours: '3 to 4 hours',
    sectionTitle: ['Your care preferences', 'Sus preferencias de atención', 'Suas preferências de atendimento', 'Ваши предпочтения по обслуживанию', 'Preferans swen ou'],
    services: [
      { key: 'meet', name: 'Meet the doctor (prospective members)', referralSuggested: false, match: ['meet', 'introduct', 'discovery', 'consult'] },
      { key: 'annual', name: 'Annual comprehensive physical', referralSuggested: false, match: ['annual', 'physical', 'executive', 'wellness', 'comprehensive'] },
      { key: 'same-day', name: 'Same-day sick visit', referralSuggested: false, match: ['same day', 'same-day', 'sick', 'acute', 'urgent'] },
      { key: 'telehealth', name: 'Telehealth visit (video or phone)', referralSuggested: false, match: ['telehealth', 'video', 'virtual', 'phone'] },
      { key: 'house-call', name: 'House call', referralSuggested: false, match: ['house', 'home visit', 'home'] },
      { key: 'followup', name: 'Follow-up visit', referralSuggested: false, match: ['follow'] },
      { key: 'labs', name: 'Lab draw', referralSuggested: false, match: ['lab', 'blood'] },
    ],
    questions: [
      { key: 'goals', text: ['What would you most like help with this year (for example, prevention, a long-term condition, fitness, sleep)?', '¿Con qué le gustaría más recibir ayuda este año (por ejemplo, prevención, una condición crónica, actividad física, sueño)?', 'Com o que você mais gostaria de ajuda este ano (por exemplo, prevenção, uma condição crônica, atividade física, sono)?', 'С чем вам больше всего нужна помощь в этом году (например, профилактика, хроническое заболевание, физическая форма, сон)?', 'Ak kisa ou ta plis renmen jwenn èd ane sa a (pa egzanp, prevansyon, yon kondisyon ki dire lontan, fòm fizik, dòmi)?'] },
      { key: 'contactPreference', text: ['How do you prefer the doctor to reach you (text, phone call, email, video), and at what times?', '¿Cómo prefiere que el médico se comunique con usted (mensaje de texto, llamada, correo, video) y en qué horario?', 'Como você prefere que o médico entre em contato (mensagem, ligação, e-mail, vídeo) e em quais horários?', 'Как вам удобнее, чтобы врач связывался с вами (сообщение, звонок, электронная почта, видео), и в какое время?', 'Kijan ou prefere doktè a kontakte ou (tèks, apèl, imel, videyo), epi a ki lè?'] },
      { key: 'otherCare', text: ['List specialists you see and any recent hospital or urgent care visits.', 'Indique los especialistas que visita y cualquier visita reciente al hospital o a urgencias.', 'Liste os especialistas que você consulta e qualquer ida recente ao hospital ou pronto atendimento.', 'Перечислите специалистов, у которых вы наблюдаетесь, и недавние обращения в больницу или неотложную помощь.', 'Site espesyalis ou wè yo ak nenpòt vizit lopital oswa ijans ou fèk fè.'] },
      { key: 'travel', text: ['Do you travel often or live part of the year elsewhere? Tell us where, so we can plan telehealth or local care.', '¿Viaja con frecuencia o vive parte del año en otro lugar? Indíquenos dónde, para planificar telemedicina o atención local.', 'Você viaja com frequência ou mora parte do ano em outro lugar? Diga onde, para planejarmos telemedicina ou atendimento local.', 'Часто ли вы путешествуете или живёте часть года в другом месте? Укажите где, чтобы мы спланировали телемедицину или местную помощь.', 'Èske ou vwayaje souvan oswa ou viv yon pati nan ane a yon lòt kote? Di nou ki kote, pou nou ka planifye telesante oswa swen lokal.'] },
    ],
    practiceProvides: [
      'Doctor list with each doctor’s EMR provider ID and whether their membership panel is open',
      'EMR appointment-type ID for each service members should book, and typical visit length',
      'Membership tiers and fees (individual, couple, family), and whether visits are also billed to insurance',
      'Membership agreement wording, reviewed by the practice’s attorney',
      'Accepted insurance plans for hybrid billing, and whether self-pay visits are offered',
      'After-hours protocol: how members reach the doctor, and when to call 911',
      'Telehealth link the practice uses (for example, its EHR video visits) and house-call area',
    ],
  },
  'primary-care': {
    id: 'primary-care', label: 'Primary care', specialtyName: 'Primary Care', setupHours: '2 to 3 hours',
    sectionTitle: ['Primary care questions', 'Preguntas de atención primaria', 'Perguntas de atenção primária', 'Вопросы для терапевта', 'Kesyon swen primè'],
    services: [
      { key: 'new-patient', name: 'New patient visit', referralSuggested: false, match: ['new patient', 'establish', 'consult'] },
      { key: 'annual', name: 'Annual physical', referralSuggested: false, match: ['annual', 'physical', 'wellness', 'preventive'] },
      { key: 'sick', name: 'Sick visit', referralSuggested: false, match: ['sick', 'acute', 'same day', 'same-day'] },
      { key: 'followup', name: 'Follow-up visit', referralSuggested: false, match: ['follow'] },
    ],
    questions: [
      { key: 'lastCheckup', text: ['When was your last check-up, and do you know of any screenings or vaccines that are due?', '¿Cuándo fue su último chequeo y sabe si le corresponde algún examen o vacuna?', 'Quando foi seu último check-up e sabe se algum exame ou vacina está pendente?', 'Когда был ваш последний осмотр и знаете ли вы о необходимых обследованиях или прививках?', 'Ki dènye fwa ou te fè yon egzamen jeneral, epi èske ou konnen si gen tès oswa vaksen ou dwe fè?'] },
      { key: 'otherDoctors', text: ['List other doctors or specialists you see regularly.', 'Indique otros médicos o especialistas que visita con regularidad.', 'Liste outros médicos ou especialistas que você consulta regularmente.', 'Перечислите других врачей или специалистов, к которым вы регулярно обращаетесь.', 'Site lòt doktè oswa espesyalis ou wè regilyèman.'] },
      { key: 'forms', text: ['Do you need any forms completed at this visit (school, work, sports)?', '¿Necesita que se complete algún formulario en esta visita (escuela, trabajo, deportes)?', 'Precisa que algum formulário seja preenchido nesta consulta (escola, trabalho, esportes)?', 'Нужно ли заполнить какие-либо формы во время визита (школа, работа, спорт)?', 'Èske ou bezwen ranpli fòm nan vizit sa a (lekòl, travay, espò)?'] },
    ],
    practiceProvides: commonProvides,
  },
  cardiology: {
    id: 'cardiology', label: 'Cardiology', specialtyName: 'Cardiology', setupHours: '3 to 4 hours',
    sectionTitle: ['Heart health questions', 'Preguntas sobre salud del corazón', 'Perguntas sobre saúde do coração', 'Вопросы о здоровье сердца', 'Kesyon sou sante kè'],
    services: [
      { key: 'consult', name: 'Cardiology consultation', referralSuggested: true, match: ['consult', 'new patient'] },
      { key: 'followup', name: 'Cardiology follow-up', referralSuggested: false, match: ['follow'] },
      { key: 'stress', name: 'Stress test', referralSuggested: false, match: ['stress'] },
      { key: 'echo', name: 'Echocardiogram', referralSuggested: false, match: ['echo'] },
      { key: 'device', name: 'Pacemaker or defibrillator check', referralSuggested: false, match: ['pacemaker', 'defibrillator', 'device'] },
    ],
    questions: [
      { key: 'symptoms', text: ['Describe any chest pain, shortness of breath, palpitations, fainting or leg swelling, and when it happens.', 'Describa cualquier dolor de pecho, falta de aire, palpitaciones, desmayos o hinchazón de piernas, y cuándo ocurre.', 'Descreva qualquer dor no peito, falta de ar, palpitações, desmaios ou inchaço nas pernas, e quando acontece.', 'Опишите боль в груди, одышку, сердцебиение, обмороки или отёки ног, если они есть, и когда они возникают.', 'Dekri nenpòt doulè nan pwatrin, souf kout, palpitasyon, endispozisyon oswa janm anfle, ak ki lè sa rive.'] },
      { key: 'device', text: ['Do you have a pacemaker, defibrillator or other heart device? If yes, what type?', '¿Tiene marcapasos, desfibrilador u otro dispositivo cardíaco? Si es así, ¿de qué tipo?', 'Você tem marcapasso, desfibrilador ou outro dispositivo cardíaco? Se sim, de que tipo?', 'Есть ли у вас кардиостимулятор, дефибриллятор или другое устройство для сердца? Если да, какое?', 'Èske ou gen yon pasmekè, defibrilatè oswa lòt aparèy pou kè? Si wi, ki kalite?'] },
      { key: 'recentTests', text: ['List any recent heart tests (EKG, echo, stress test, monitor) and where they were done.', 'Indique pruebas cardíacas recientes (electrocardiograma, ecocardiograma, prueba de esfuerzo, monitor) y dónde se hicieron.', 'Liste exames cardíacos recentes (eletrocardiograma, ecocardiograma, teste de esforço, monitor) e onde foram feitos.', 'Перечислите недавние обследования сердца (ЭКГ, ЭхоКГ, нагрузочный тест, монитор) и где они проводились.', 'Site tès kè ou fèk fè (EKG, eko, tès estrès, monitè) ak ki kote yo te fè yo.'] },
    ],
    practiceProvides: [...commonProvides, 'Which visit types need a referral, and device-clinic scheduling rules'],
  },
  dermatology: {
    id: 'dermatology', label: 'Dermatology', specialtyName: 'Dermatology', setupHours: '2 to 3 hours',
    sectionTitle: ['Skin questions', 'Preguntas sobre la piel', 'Perguntas sobre a pele', 'Вопросы о коже', 'Kesyon sou po'],
    services: [
      { key: 'new-concern', name: 'New skin concern', referralSuggested: false, match: ['new', 'concern', 'consult'] },
      { key: 'skin-check', name: 'Full-body skin check', referralSuggested: false, match: ['skin check', 'full body', 'full-body', 'screening', 'mole'] },
      { key: 'followup', name: 'Dermatology follow-up', referralSuggested: false, match: ['follow'] },
      { key: 'cosmetic', name: 'Cosmetic consultation', referralSuggested: false, match: ['cosmetic', 'aesthetic'] },
    ],
    questions: [
      { key: 'concern', text: ['Describe the skin, hair or nail concern: where it is and how long you have had it.', 'Describa el problema de piel, cabello o uñas: dónde está y desde cuándo lo tiene.', 'Descreva o problema de pele, cabelo ou unhas: onde está e há quanto tempo o tem.', 'Опишите проблему с кожей, волосами или ногтями: где она и как давно появилась.', 'Dekri pwoblèm po, cheve oswa zong lan: ki kote li ye ak depi konbe tan ou genyen li.'] },
      { key: 'changes', text: ['Has the area changed in size, color or shape, or bled?', '¿La zona ha cambiado de tamaño, color o forma, o ha sangrado?', 'A área mudou de tamanho, cor ou formato, ou sangrou?', 'Изменился ли участок по размеру, цвету или форме, было ли кровотечение?', 'Èske zòn nan chanje gwosè, koulè oswa fòm, oswa èske li te senyen?'] },
      { key: 'tried', text: ['List skin products, treatments or prescriptions you have already tried.', 'Indique productos, tratamientos o recetas para la piel que ya probó.', 'Liste produtos, tratamentos ou receitas para a pele que você já tentou.', 'Перечислите средства, процедуры или лекарства для кожи, которые вы уже пробовали.', 'Site pwodui, tretman oswa preskripsyon pou po ou deja eseye.'] },
      { key: 'skinCancer', text: ['Have you or a close family member had skin cancer?', '¿Usted o un familiar cercano ha tenido cáncer de piel?', 'Você ou um familiar próximo já teve câncer de pele?', 'Был ли у вас или близких родственников рак кожи?', 'Èske ou menm oswa yon fanmi pwòch te gen kansè po?'] },
    ],
    practiceProvides: [...commonProvides, 'Which services are self-pay (for example cosmetic) and any photo or prep instructions'],
  },
  gastroenterology: {
    id: 'gastroenterology', label: 'Gastroenterology (GI)', specialtyName: 'Gastroenterology', setupHours: '3 to 4 hours',
    sectionTitle: ['Digestive health questions', 'Preguntas sobre salud digestiva', 'Perguntas sobre saúde digestiva', 'Вопросы о пищеварении', 'Kesyon sou sante dijestif'],
    services: [
      { key: 'consult', name: 'GI consultation', referralSuggested: true, match: ['consult', 'new patient'] },
      { key: 'screening', name: 'Colonoscopy screening visit', referralSuggested: true, match: ['colonoscopy', 'screening'] },
      { key: 'followup', name: 'GI follow-up', referralSuggested: false, match: ['follow'] },
      { key: 'post-procedure', name: 'Post-procedure follow-up', referralSuggested: false, match: ['post-procedure', 'post procedure', 'procedure'] },
    ],
    questions: [
      { key: 'symptoms', text: ['Describe your digestive symptoms (for example pain, heartburn, bowel changes or bleeding) and how long you have had them.', 'Describa sus síntomas digestivos (por ejemplo dolor, acidez, cambios intestinales o sangrado) y desde cuándo los tiene.', 'Descreva seus sintomas digestivos (por exemplo dor, azia, alterações intestinais ou sangramento) e há quanto tempo os tem.', 'Опишите симптомы со стороны пищеварения (например боль, изжога, изменения стула или кровотечение) и как давно они есть.', 'Dekri sentòm dijestif ou yo (pa egzanp doulè, zègrè, chanjman nan twalèt oswa senyen) ak depi konbe tan ou genyen yo.'] },
      { key: 'priorScopes', text: ['When and where was your last colonoscopy or endoscopy, if you have had one?', '¿Cuándo y dónde fue su última colonoscopia o endoscopia, si se la ha hecho?', 'Quando e onde foi sua última colonoscopia ou endoscopia, se já fez?', 'Когда и где была ваша последняя колоноскопия или эндоскопия, если вы их проходили?', 'Ki lè ak ki kote ou te fè dènye kolonoskopi oswa andoskopi, si ou te fè youn?'] },
      { key: 'thinners', text: ['Do you take blood thinners or diabetes medicines? This helps if a procedure is planned.', '¿Toma anticoagulantes o medicamentos para la diabetes? Esto ayuda si se planea un procedimiento.', 'Você toma anticoagulantes ou remédios para diabetes? Isso ajuda se um procedimento for planejado.', 'Принимаете ли вы препараты для разжижения крови или от диабета? Это важно, если планируется процедура.', 'Èske ou pran medikaman pou san an pa kaye oswa pou dyabèt? Sa ede si yo planifye yon pwosedi.'] },
    ],
    practiceProvides: [...commonProvides, 'Which visit types need a referral, and procedure prep instructions to share after booking'],
  },
  dental: {
    id: 'dental', label: 'Dental (general dentistry)', specialtyName: 'Dentistry', setupHours: '2 to 3 hours',
    sectionTitle: ['Dental questions', 'Preguntas dentales', 'Perguntas odontológicas', 'Стоматологические вопросы', 'Kesyon sou dan'],
    services: [
      { key: 'new-patient', name: 'New patient exam and cleaning', referralSuggested: false, match: ['new patient', 'comprehensive'] },
      { key: 'cleaning', name: 'Cleaning and checkup', referralSuggested: false, match: ['cleaning', 'hygiene', 'prophy', 'recall', 'checkup', 'check-up'] },
      { key: 'emergency', name: 'Tooth pain or dental emergency', referralSuggested: false, match: ['emergency', 'pain', 'toothache', 'limited'] },
      { key: 'consult', name: 'Treatment consultation', referralSuggested: false, match: ['consult', 'crown', 'implant', 'treatment'] },
      { key: 'cosmetic', name: 'Cosmetic or whitening consultation', referralSuggested: false, match: ['cosmetic', 'whitening', 'veneer', 'invisalign', 'aligner'] },
    ],
    questions: [
      { key: 'lastVisit', text: ['When was your last dental visit and your last dental X-rays?', '¿Cuándo fue su última visita al dentista y sus últimas radiografías dentales?', 'Quando foi sua última consulta ao dentista e suas últimas radiografias dentárias?', 'Когда вы в последний раз были у стоматолога и делали снимки зубов?', 'Ki dènye fwa ou te wè yon dantis epi fè radyografi dan?'] },
      { key: 'concern', text: ['Do you have tooth pain, sensitivity, bleeding gums or a broken tooth? Where, and since when?', '¿Tiene dolor o sensibilidad dental, encías que sangran o un diente roto? ¿Dónde y desde cuándo?', 'Você tem dor ou sensibilidade nos dentes, gengiva sangrando ou dente quebrado? Onde e desde quando?', 'Есть ли зубная боль, чувствительность, кровоточивость дёсен или сломанный зуб? Где и с какого времени?', 'Èske ou gen doulè dan, sansiblite, jansiv k ap senyen oswa yon dan kase? Ki kote, epi depi kilè?'] },
      { key: 'premedication', text: ['Has a doctor told you to take antibiotics before dental work (for example for a heart condition or joint replacement)?', '¿Algún médico le indicó tomar antibióticos antes de un tratamiento dental (por ejemplo por una afección cardíaca o una prótesis articular)?', 'Algum médico indicou tomar antibiótico antes de tratamento dentário (por exemplo por problema cardíaco ou prótese articular)?', 'Говорил ли врач принимать антибиотики перед лечением зубов (например, из-за болезни сердца или протеза сустава)?', 'Èske yon doktè te di ou pran antibyotik anvan travay sou dan (pa egzanp pou yon pwoblèm kè oswa yon jwenti atifisyèl)?'] },
      { key: 'comfort', text: ['Is there anything that would make your visit more comfortable (for example dental anxiety)?', '¿Hay algo que haría su visita más cómoda (por ejemplo, ansiedad dental)?', 'Há algo que tornaria sua consulta mais confortável (por exemplo, ansiedade com dentista)?', 'Что поможет сделать визит комфортнее (например, если вы боитесь лечения зубов)?', 'Èske gen yon bagay ki ta fè vizit ou pi konfòtab (pa egzanp si ou pè dantis)?'] },
    ],
    practiceProvides: [...commonProvides.map(item => item.replace('Doctor list with each doctor’s', 'Dentist and hygienist list with each provider’s')), 'Dental insurance plans accepted, and new-patient X-ray and cleaning rules'],
  },
  veterinary: {
    id: 'veterinary', label: 'Veterinary', specialtyName: 'Veterinary care', setupHours: '3 to 4 hours',
    sectionTitle: ['Questions about your pet today', 'Preguntas sobre su mascota hoy', 'Perguntas sobre seu animal hoje', 'Вопросы о питомце сегодня', 'Kesyon sou bèt ou jodi a'],
    services: [
      { key: 'wellness', name: 'Wellness exam and vaccines', referralSuggested: false, match: ['wellness', 'vaccine', 'annual', 'checkup', 'check-up'] },
      { key: 'sick', name: 'Sick or injured pet visit', referralSuggested: false, match: ['sick', 'injur', 'urgent', 'problem'] },
      { key: 'dental', name: 'Pet dental cleaning consultation', referralSuggested: false, match: ['dental', 'teeth'] },
      { key: 'surgery', name: 'Surgery consultation (including spay or neuter)', referralSuggested: false, match: ['surgery', 'spay', 'neuter'] },
      { key: 'followup', name: 'Follow-up visit', referralSuggested: false, match: ['follow', 'recheck'] },
    ],
    questions: [
      { key: 'normal', text: ['Is your pet eating, drinking and using the bathroom normally? If not, what has changed?', '¿Su mascota come, bebe y hace sus necesidades con normalidad? Si no, ¿qué cambió?', 'Seu animal está comendo, bebendo e fazendo as necessidades normalmente? Se não, o que mudou?', 'Питомец нормально ест, пьёт и ходит в туалет? Если нет, что изменилось?', 'Èske bèt ou ap manje, bwè epi fè bezwen li nòmalman? Si non, kisa ki chanje?'] },
      { key: 'symptoms', text: ['Any vomiting, diarrhea, coughing, itching or limping? Since when?', '¿Vómitos, diarrea, tos, picazón o cojera? ¿Desde cuándo?', 'Vômito, diarreia, tosse, coceira ou mancando? Desde quando?', 'Есть ли рвота, понос, кашель, зуд или хромота? С какого времени?', 'Èske li gen vomisman, dyare, tous, grate oswa l ap bwete? Depi kilè?'] },
      { key: 'fixed', text: ['Is your pet spayed or neutered?', '¿Su mascota está esterilizada o castrada?', 'Seu animal é castrado?', 'Питомец стерилизован или кастрирован?', 'Èske bèt ou sterilize?'] },
    ],
    practiceProvides: ['Veterinarian list with each provider’s practice-system ID and whether they see new clients', 'Practice-system appointment-type ID for each service clients should book', 'Species the practice sees, and any species-specific booking rules', 'Front-desk phone number and emergency or after-hours clinic to refer to'],
  },
};

export const isSpecialtyTemplateId = (value: unknown): value is SpecialtyTemplateId => typeof value === 'string' && (specialtyTemplateIds as readonly string[]).includes(value);
export const specialtyTemplate = (id: unknown): SpecialtyTemplate | null => isSpecialtyTemplateId(id) ? specialtyTemplates[id] : null;

// Finds the practice's existing EMR-mapped service that best matches each template service.
// Matching is by name only and is a suggestion for the person doing setup; nothing is renamed or remapped.
export function matchTemplateServices(scheduling: SchedulingConfig, template: SpecialtyTemplate) {
  const services = scheduling.specialties.flatMap(s => s.services);
  const used = new Set<string>();
  return template.services.map(item => {
    const hit = services.find(s => !used.has(s.id) && item.match.some(word => s.name.toLowerCase().includes(word)));
    if (hit) used.add(hit.id);
    return { service: item, practiceServiceId: hit?.id ?? null, practiceServiceName: hit?.name ?? null };
  });
}

// Referral rules suggested by the template, applied to the services that matched.
export function suggestedReferralServices(scheduling: SchedulingConfig, template: SpecialtyTemplate): string[] {
  return matchTemplateServices(scheduling, template).filter(m => m.service.referralSuggested && m.practiceServiceId).map(m => m.practiceServiceId!);
}

export type StarterDoctor = { name: string; emrId: string; acceptsNewPatients?: boolean };
// Builds the scheduling setup for a new practice from a template. Services without an EMR
// appointment-type ID are marked UNMAPPED and hidden from patients until setup maps them.
export function starterScheduling(templateId: SpecialtyTemplateId, doctors: StarterDoctor[], serviceEmrIds: Record<string, string> = {}): SchedulingConfig {
  const template = specialtyTemplates[templateId];
  if (!doctors.length) throw new Error('Add at least one doctor.');
  const specialtyId = `tpl-${template.id}`;
  const doctorIds = doctors.map((d, i) => `tpl-${template.id}-doctor-${i + 1}`);
  const services = template.services.map(s => {
    const emrId = serviceEmrIds[s.key]?.trim();
    return { id: `${specialtyId}-${s.key}`, emrId: emrId || `UNMAPPED-${s.key}`, name: s.name, visible: Boolean(emrId), doctorIds };
  });
  return {
    specialties: [{ id: specialtyId, emrId: `UNMAPPED-${template.id}`, name: template.specialtyName, visible: true, services }],
    doctors: doctors.map((d, i) => {
      if (!d.name.trim() || !d.emrId.trim()) throw new Error('Each doctor needs a name and EMR provider ID.');
      const allowed = d.acceptsNewPatients !== false;
      return { id: doctorIds[i], emrId: d.emrId.trim(), name: d.name.trim(), specialtyIds: [specialtyId], serviceIds: services.map(s => s.id), visible: true, practiceNewPatients: allowed, emrNewPatientEligibility: allowed ? 'allowed' as const : 'existing_only' as const };
    }),
  };
}
