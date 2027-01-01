import { Shield } from 'lucide-react';

export default function RunApprovals({ requests, decide }) {
  if (!requests?.length) return null;
  return (
    <section className="run-approvals nodrag nopan nowheel" aria-label="Запросы подтверждения"
      onClick={event => event.stopPropagation()}>
      {requests.map(request => (
        <div className="run-approval" key={request.id}>
          <h3><Shield size={14} />{request.kind === 'permissions' ? 'Дополнительные разрешения' :
            request.networkHost ? 'Запрос доступа к сети' : request.kind === 'file' ? 'Подтверждение изменения файлов' : 'Подтверждение команды'}</h3>
          {request.reason && <p>{request.reason}</p>}
          {request.command && <pre>{request.command}</pre>}
          {request.permissionNetwork && <p>Доступ к сети</p>}
          {Boolean(request.permissionPaths?.length) && <pre dir="ltr">{request.permissionPaths
            .map(({ path, access }) => `${access === 'write' ? 'Запись' : 'Чтение'} ${path}`).join('\n')}</pre>}
          {(request.networkHost || request.grantRoot || request.cwd) && (
            <p className="approval-location">{request.networkHost || request.grantRoot || request.cwd}</p>
          )}
          <div className="approval-actions">
            <button type="button" className="button outline" onClick={() => decide(request.id, 'decline')}
              disabled={Boolean(request.submitting)}>Отклонить</button>
            <button type="button" className="button primary" onClick={() => decide(request.id, 'accept')}
              disabled={Boolean(request.submitting) || request.canAccept === false}>
              {request.kind === 'permissions' ? 'Разрешить до конца запроса' : 'Разрешить один раз'}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
