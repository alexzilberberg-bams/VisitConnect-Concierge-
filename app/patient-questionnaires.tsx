import { specialtyTemplate, type SpecialtyTemplateId } from '../lib/specialty-templates';
import { draftAnswers, draftSpecialtyAnswers, encodeQuestionnaire, fieldLabels, questionnaireCopy, questionnaireSections, questionnaireText, readQuestionnaire, sectionTitle, QUESTIONNAIRE_VERSION, type QuestionnaireVersion } from '../lib/questionnaires';

export function PatientQuestionnaires({ value, language, template: templateId = '', version = QUESTIONNAIRE_VERSION, live = false, onChange }: { value: string; language: string; template?: SpecialtyTemplateId | ''; version?: QuestionnaireVersion; live?: boolean; onChange: (value: string) => void }) {
  const answers = draftAnswers(value);
  const template = specialtyTemplate(templateId);
  const extra = draftSpecialtyAnswers(value, templateId);
  const specialty = template ? { template: template.id, answers: extra } : undefined;
  const text = (values: readonly string[]) => questionnaireText(values, language);
  const labels = fieldLabels(version);
  return <section className="patientQuestionnaires" aria-labelledby="questionnaire-heading">
    <h3 id="questionnaire-heading">{text(questionnaireCopy.heading)}</h3>
    <p className="hint">{text(live ? questionnaireCopy.instructionsLive : questionnaireCopy.instructions)}</p>
    {questionnaireSections.map((section, index) => <section className="questionnaireCard" key={index}>
      <h4><span className="questionnaireNumber">{index + 1}</span>{text(sectionTitle(index, version))}</h4>
      {section.keys.map(key => <label className="field" key={key}><span>{text(labels[key])}</span><textarea required rows={2} maxLength={600} value={answers[key]} onChange={event => onChange(encodeQuestionnaire({ ...answers, [key]: event.target.value }, specialty, version))}/></label>)}
    </section>)}
    {template && <section className="questionnaireCard">
      <h4><span className="questionnaireNumber">{questionnaireSections.length + 1}</span>{text(template.sectionTitle)}</h4>
      {template.questions.map(q => <label className="field" key={q.key}><span>{text(q.text)}</span><textarea required rows={2} maxLength={600} value={extra[q.key]} onChange={event => onChange(encodeQuestionnaire(answers, { template: template.id, answers: { ...extra, [q.key]: event.target.value } }, version))}/></label>)}
    </section>}
    <p className="hint">{version}</p>
  </section>;
}

export function QuestionnaireSummary({ value, language = 'en' }: { value?: string; language?: string }) {
  const questionnaire = readQuestionnaire(value);
  if (!questionnaire) return null;
  const template = specialtyTemplate(questionnaire.specialty?.template);
  const text = (values: readonly string[]) => questionnaireText(values, language);
  return <div className="questionnaireSummary">{questionnaireSections.map((section, index) => <section key={index}><h4>{text(sectionTitle(index, questionnaire.version))}</h4><dl className="summary">{section.keys.map(key => <div key={key}><dt>{text(fieldLabels(questionnaire.version)[key])}</dt><dd>{questionnaire.answers[key]}</dd></div>)}</dl></section>)}{template && questionnaire.specialty && <section><h4>{text(template.sectionTitle)}</h4><dl className="summary">{template.questions.map(q => <div key={q.key}><dt>{text(q.text)}</dt><dd>{questionnaire.specialty!.answers[q.key]}</dd></div>)}</dl></section>}</div>;
}
