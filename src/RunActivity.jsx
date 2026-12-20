import { useState } from 'react';
import {
  Activity, Check, ChevronRight, Circle, FileCode2, Files, GitCompare, ListChecks, LoaderCircle, Terminal, X,
} from 'lucide-react';
import './run-activity.css';

const pending = { label: 'Ожидает', tone: 'pending', Icon: Circle };
const running = { label: 'В процессе', tone: 'running', Icon: LoaderCircle };
const done = { label: 'Готово', tone: 'done', Icon: Check };
const failed = { label: 'Ошибка', tone: 'failed', Icon: X };
const stopped = { label: 'Остановлено', tone: 'pending', Icon: X };
const states = {
  pending, queued: pending, notstarted: pending,
  active: running, started: running, inprogress: running, running,
  completed: done, complete: done, success: done, succeeded: done, done,
  failed, error: failed, declined: stopped, skipped: stopped, interrupted: stopped,
  cancelled: stopped, canceled: stopped,
};
const fileLabels = {
  add: 'Добавлен', added: 'Добавлен', create: 'Добавлен',
  delete: 'Удалён', deleted: 'Удалён', remove: 'Удалён',
  update: 'Изменён', updated: 'Изменён', modified: 'Изменён',
  rename: 'Перемещён', move: 'Перемещён',
};
const entryLimit = 40;
const fileLimit = 30;
const lineLimit = 240;
const characterLimit = 18_000;

function getStatus(status, exitCode) {
  if (Number.isInteger(exitCode)) return exitCode === 0 ? done : failed;
  const key = String(status ?? '').toLowerCase().replace(/[-_ ]/g, '');
  return Object.hasOwn(states, key) ? states[key] : undefined;
}

function Disclosure({ summary, summaryClassName, children, ...props }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details {...props} onToggle={event => {
      if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
    }}>
      <summary className={summaryClassName}>{summary}</summary>
      {expanded && children}
    </details>
  );
}

function Status({ value, exitCode, iconOnly = false }) {
  const status = getStatus(value, exitCode);
  if (!status) return null;
  const { Icon, tone, label } = status;
  return (
    <span className="run-activity-status" data-tone={tone}>
      <Icon size={12} strokeWidth={2} aria-hidden="true" />
      <span className={iconOnly ? 'run-activity-sr-only' : undefined}>{label}</span>
    </span>
  );
}

function Arrow() {
  return <ChevronRight className="run-activity-chevron" size={13} strokeWidth={1.9} aria-hidden="true" />;
}

function displayedText(text, keepTail = false) {
  const characters = keepTail ? text.slice(-characterLimit) : text.slice(0, characterLimit);
  const lines = characters.split(/\r?\n/);
  return {
    lines: keepTail ? lines.slice(-lineLimit) : lines.slice(0, lineLimit),
    omitted: text.length > characters.length || lines.length > lineLimit,
  };
}

function diffTone(line) {
  if (/^(diff |index |--- |\+\+\+ |@@|\\ No newline)/.test(line)) return 'meta';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'remove';
  return undefined;
}

function DiffBlock({ diff, truncated }) {
  const { lines, omitted } = displayedText(diff);
  return (
    <div className="run-activity-body">
      <pre className="run-activity-code run-activity-diff" tabIndex={0} aria-label="Изменения в файлах">
        {lines.map((line, index) => (
          <span key={index} data-tone={diffTone(line)}>{line}{'\n'}</span>
        ))}
      </pre>
      {(omitted || truncated) && <p className="run-activity-note">Показана часть изменений.</p>}
    </div>
  );
}

function CommandOutput({ output, truncated }) {
  if (typeof output !== 'string' || !output) {
    return truncated ? <p className="run-activity-note">Данные команды сокращены.</p> : null;
  }
  const { lines, omitted } = displayedText(output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ''), true);
  return (
    <>
      <pre className="run-activity-code" tabIndex={0} aria-label="Вывод команды">{lines.join('\n')}</pre>
      {(omitted || truncated) && <p className="run-activity-note">Показана часть вывода.</p>}
    </>
  );
}

function Command({ event }) {
  const { command, exitCode, output, status, truncated } = event;
  return (
    <Disclosure className="run-activity-item" summary={(
      <>
        <Arrow />
        <Terminal size={14} aria-hidden="true" />
        <span className="run-activity-title run-activity-command" title={command}>{command || 'Команда'}</span>
        <Status value={status} exitCode={exitCode} />
      </>
    )}>
      <div className="run-activity-body">
        {command && <pre className="run-activity-code run-activity-command-full" aria-label="Команда">{command.slice(0, characterLimit)}</pre>}
        <CommandOutput output={output} truncated={truncated} />
        {Number.isInteger(exitCode) && <p className="run-activity-note">Код выхода {exitCode}</p>}
      </div>
    </Disclosure>
  );
}

function ChangedPath({ file }) {
  const kind = typeof file.kind === 'string' ? file.kind : file.kind?.type;
  return (
    <>
      <FileCode2 size={13} aria-hidden="true" />
      <span className="run-activity-title run-activity-command" title={file.path}>{file.path}</span>
      {Object.hasOwn(fileLabels, kind) && <span className="run-activity-file-kind">{fileLabels[kind]}</span>}
    </>
  );
}

function ChangedFiles({ event }) {
  const files = event.files ?? [];
  return (
    <Disclosure className="run-activity-item" summary={(
      <>
        <Arrow />
        <Files size={14} aria-hidden="true" />
        <span className="run-activity-title">Файлы · {files.length}</span>
        <Status value={event.status} />
      </>
    )}>
      <ul className="run-activity-files">
        {files.slice(0, fileLimit).map((file, index) => (
          <li key={file.path + index}>
            {file.diff ? (
              <Disclosure className="run-activity-file" summary={<><Arrow /><ChangedPath file={file} /></>}>
                <DiffBlock diff={file.diff} />
              </Disclosure>
            ) : <div className="run-activity-file-line"><ChangedPath file={file} /></div>}
          </li>
        ))}
      </ul>
      {(files.length > fileLimit || event.truncated) && (
        <p className="run-activity-note run-activity-limit">Показана часть данных о файлах.</p>
      )}
    </Disclosure>
  );
}

function Plan({ event }) {
  const steps = event.steps ?? [];
  return (
    <section className="run-activity-plan" aria-label="План работы">
      <header><ListChecks size={14} aria-hidden="true" /> План работы</header>
      {event.explanation && <p className="run-activity-explanation">{event.explanation.slice(0, 1200)}</p>}
      <ol>
        {steps.slice(0, fileLimit).map(({ step, status }, index) => (
          <li key={index}>
            <Status value={status || 'pending'} iconOnly />
            <span>{step}</span>
          </li>
        ))}
      </ol>
      {steps.length > fileLimit && <p className="run-activity-note">Показано {fileLimit} из {steps.length} шагов.</p>}
    </section>
  );
}

function Diff({ event }) {
  return (
    <Disclosure className="run-activity-item" summary={(
      <>
        <Arrow />
        <GitCompare size={14} aria-hidden="true" />
        <span className="run-activity-title">Все изменения</span>
      </>
    )}>
      <DiffBlock diff={event.diff ?? ''} truncated={event.truncated} />
    </Disclosure>
  );
}

const views = { command: Command, files: ChangedFiles, plan: Plan, diff: Diff };

export default function RunActivity({ activity }) {
  const entries = Array.isArray(activity) ? activity.filter(event => Object.hasOwn(views, event?.kind)) : [];
  if (!entries.length) return null;

  function handleKeys(event) {
    if (event.target.tagName === 'SUMMARY' && (event.key === 'Enter' || event.key === ' ')) {
      event.stopPropagation();
    }
    if (event.target.tagName === 'PRE' && event.key.startsWith('Arrow')) event.stopPropagation();
  }

  return (
    <Disclosure className="run-activity nodrag nopan nowheel" onKeyDown={handleKeys}
      onClick={event => event.stopPropagation()} summaryClassName="run-activity-summary" summary={(
      <>
        <Arrow />
        <Activity size={15} strokeWidth={1.8} aria-hidden="true" />
        <span className="run-activity-title">Ход выполнения</span>
        <span className="run-activity-count">{entries.length}</span>
      </>
    )}>
      <div className="run-activity-entries">
        {entries.length > entryLimit && <p className="run-activity-note">Последние {entryLimit} событий.</p>}
        {entries.slice(-entryLimit).map((event, index) => {
          const Entry = views[event.kind];
          return <Entry key={event.id ?? `${event.kind}-${index}`} event={event} />;
        })}
      </div>
    </Disclosure>
  );
}
