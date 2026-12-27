import api from '@/api';
import type { DashboardType } from '@/api/dashboard/types';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useSetBoard } from '../useSetBoard';
import { AddCardRootStyled } from './AddCard.styled';

/** Picks a saved report that is not on the board yet and adds it as a card. */
export default function AddCard({ board, tabId }: { board: DashboardType; tabId: string }): JSX.Element {
  const connections = useConnectionStore((state) => state.connections) ?? [];
  const [selected, setSelected] = useState<number>();
  const source = selected || board.connectionId || connections[0]?.id;
  const setBoard = useSetBoard(board.connectionId);
  const { data: questions } = useQuery({
    queryKey: ['questions', source],
    queryFn: () => api.question.getQuestions(Number(source)),
    enabled: !!source
  });
  const { mutate: pin } = useMutation({
    mutationFn: (questionId: number) => api.dashboard.pinToDashboard(board.id, questionId, undefined, tabId),
    onSuccess: setBoard
  });
  const onBoard = new Set(board.cards.map((card) => card.question?.id));
  const options = (questions ?? [])
    .filter((question) => !question.shared && !onBoard.has(question.id))
    .map((question): SelectInputOption => ({ value: question.id, label: question.name }));

  return (
    <AddCardRootStyled>
      {connections.length > 1 && (
        <SelectInput
          testId='dashboard-card-source'
          label='Source'
          value={String(source ?? '')}
          options={connections.map((c) => ({ label: c.name, value: c.id }))}
          onChange={(value) => setSelected(Number((value as SelectInputOption).value))}
        />
      )}
      <SelectInput
        testId='dashboard-add-card'
        label={locales.dashboard_add_card}
        // Shown only when the list is empty, where the select is disabled.
        emptylabel={locales.dashboard_add_card_none}
        value=''
        options={options}
        onChange={(value) => pin((value as SelectInputOption).value as number)}
      />
    </AddCardRootStyled>
  );
}
