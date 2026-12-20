import { useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';

function QuestionForm({ request, answer }) {
  const [values, setValues] = useState({});
  const [selected, setSelected] = useState({});
  const answers = Object.fromEntries(request.questions.map(item => [item.id, values[item.id]?.trim() || '']));
  return (
    <form className="run-approval" onSubmit={event => {
      event.preventDefault();
      answer(request.id, answers);
    }}>
      <h3><MessageCircleQuestion size={15} /> Codex уточняет</h3>
      {request.questions.map(item => {
        const choices = item.options || [];
        const choice = selected[item.id] ?? '';
        function update(value) {
          setValues(previous => ({ ...previous, [item.id]: value }));
        }
        return (
          <fieldset className="run-question" key={item.id}>
            <legend>{item.header || item.question}</legend>
            {item.header && item.header !== item.question && <p>{item.question}</p>}
            {choices.length > 0 && (
              <select aria-label={item.header || item.question} value={choice}
                onChange={event => {
                  const value = event.target.value;
                  setSelected(current => ({ ...current, [item.id]: value }));
                  update(value ? choices[Number(value)]?.label || '' : '');
                }}>
                <option value="">Выбрать ответ</option>
                {choices.map((option, index) => <option key={index} value={index}>{option.label}</option>)}
                {item.isOther && <option value="other">Свой ответ</option>}
              </select>
            )}
            {choices[Number(choice)]?.description && choice !== '' && (
              <p className="approval-location">{choices[Number(choice)].description}</p>
            )}
            {(!choices.length || choice === 'other') && (
              <input aria-label={(item.header || item.question) + (choices.length ? ' — свой ответ' : '')} autoComplete="off"
                type={item.isSecret ? 'password' : 'text'} placeholder="Твой ответ"
                value={values[item.id] || ''} maxLength={4000} onChange={event => update(event.target.value)} />
            )}
          </fieldset>
        );
      })}
      <div className="approval-actions">
        <button type="submit" className="button primary"
          disabled={Boolean(request.submitting) || Object.values(answers).some(value => !value)}>Ответить Codex</button>
      </div>
    </form>
  );
}

export default function RunQuestions({ requests, answer }) {
  if (!requests?.length) return null;
  return (
    <section className="run-approvals run-questions nodrag nopan nowheel" aria-label="Вопросы Codex"
      onClick={event => event.stopPropagation()}>
      {requests.map(request => <QuestionForm key={request.id} request={request} answer={answer} />)}
    </section>
  );
}
