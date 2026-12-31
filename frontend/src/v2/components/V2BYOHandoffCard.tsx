import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { V2Message } from '../hooks/useV2PodDetail';

interface V2BYOHandoffCardProps {
  message: V2Message;
  authorLabel: string;
  time: string | null;
}

const V2BYOHandoffCard: React.FC<V2BYOHandoffCardProps> = ({ message, authorLabel, time }) => {
  const { t } = useTranslation();
  const payload = message.payload || {};
  const search = new URLSearchParams();
  if (typeof payload.podId === 'string') search.set('pod', payload.podId);
  if (typeof payload.agentName === 'string') search.set('name', payload.agentName);
  return (
    <div className="v2-byo-handoff">
      <div className="v2-byo-handoff__agent">{authorLabel} {time}</div>
      <p>{t('sessionMcp.stepPaste')}</p>
      <Link className="v2p-b v2p-b-s" to={`/v2/agents/byo?${search}`}>{t('sessionMcp.title')}</Link>
    </div>
  );
};

export default V2BYOHandoffCard;
