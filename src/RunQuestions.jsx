import { MessageCircleQuestion } from 'lucide-react';

function QuestionForm({ request, edit, answer }) {
  const answers = Object.fromEntries(request.questions.map(item => [item.id, request.draft?.[item.id]?.value?.trim() || '']));
  return (
    <form className="run-approval" onSubmit={event => {
      event.preventDefault();
      answer(request.id, answers);
    }}>
      <h3><MessageCircleQuestion size={15} /> Codex уточняет</h3>
      {request.questions.map(item => {
        const choices = item.options || [];
        const { choice = '', value = '' } = request.draft?.[item.id] ?? {};
        return (
          <fieldset className="run-question" key={item.id}>
            <legend>{item.header || item.question}</legend>
            {item.header && item.header !== item.question && <p>{item.question}</p>}
            {choices.length > 0 && (
              <select aria-label={item.header || item.question} value={choice}
                onChange={event => {
                  const next = event.target.value;
                  edit(request.id, item.id, { choice: next, value: next ? choices[Number(next)]?.label || '' : '' });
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
                value={value} maxLength={4000}
                onChange={event => edit(request.id, item.id, { choice, value: event.target.value })} />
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

export default function RunQuestions({ requests, edit, answer }) {
  if (!requests?.length) return null;
  return (
    <section className="run-approvals run-questions nodrag nopan nowheel" aria-label="Вопросы Codex"
      onClick={event => event.stopPropagation()}>
      {requests.map(request => <QuestionForm key={request.id} request={request} edit={edit} answer={answer} />)}
    </section>
  );
}
