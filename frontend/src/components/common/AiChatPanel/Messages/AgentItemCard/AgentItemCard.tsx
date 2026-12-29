import type { AiAgentItem } from '@/types';
import type { JSX } from 'react';
import ActionCard from '../ActionCard/ActionCard';
import PlanCard from '../PlanCard/PlanCard';
import ProposalItem from './ProposalItem/ProposalItem';

export default function AgentItemCard({ item }: { item: AiAgentItem }): JSX.Element | null {
  switch (item.kind) {
    case 'diagram_diff':
      return <ProposalItem changesetId={item.changesetId} />;
    case 'plan':
      return <PlanCard steps={item.steps} />;
    case 'action':
      return <ActionCard action={item.action} />;
    default:
      return null;
  }
}
