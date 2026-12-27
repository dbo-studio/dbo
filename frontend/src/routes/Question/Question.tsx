import api from '@/api';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import ReportEditor from '@/components/common/AgentWorkspace/ReportEditor/ReportEditor';
import type { ChartReport } from '@/components/common/AiChatPanel/utils/chartReport';
import { useSelectedTab } from '@/hooks';
import locales from '@/locales';
import type { QuestionTabType } from '@/types/Tab';
import { Box, CircularProgress } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTabStore } from '@/store/tabStore/tab.store';
import { autoChart, missingParams, questionParams } from '@/core/charts/chartSpec';

/** A saved question opened from the tree: SQL, chart settings and a live preview. */
export default function Question(): JSX.Element {
  const tab = useSelectedTab() as QuestionTabType;
  const connectionId = Number(tab.connectionId);
  const { data: questions, isLoading } = useQuery({
    queryKey: ['questions', connectionId],
    queryFn: () => api.question.getQuestions(connectionId),
    enabled: !!tab.questionId
  });
  const question = questions?.find((item) => item.id === tab.questionId);
  const { data: result, isFetching: running } = useQuery({
    queryKey: ['question-run', tab.questionId, question?.params],
    queryFn: () => api.question.runQuestion(Number(tab.questionId), question?.params),
    // A report whose {{filters}} lack defaults waits for the user to fill them in the editor.
    enabled: !!question && missingParams(questionParams(question.sql), question.params).length === 0
  });

  const draft = tab.draft;
  const { data: preview, isLoading: previewing } = useQuery({
    queryKey: ['report-preview', connectionId, tab.id, draft],
    queryFn: ({ signal }) =>
      api.question.previewQuestion(
        { connectionId, sql: draft?.sql ?? '', database: draft?.database, schema: draft?.schema, params: {} },
        signal
      ),
    enabled: !!draft?.preview && questionParams(draft.sql).length === 0,
    retry: false,
    refetchOnWindowFocus: false
  });
  if (draft) {
    if (previewing) return <CircularProgress aria-label={locales.loading} size={20} />;
    const rows = preview?.rows ?? [];
    const columns = preview?.columns?.map((column) => column.name) ?? Object.keys(rows[0] ?? {});
    const draftReport: ChartReport = {
      id: tab.id,
      title: tab.name,
      sql: draft.sql,
      rows,
      columns,
      spec: autoChart(rows, columns)
    };
    const promote = (saved: ChartReport): void => {
      const store = useTabStore.getState();
      store.updateTabs(
        store.tabs.map((item) =>
          item.id === tab.id
            ? {
                ...item,
                draft: undefined,
                questionId: saved.questionId,
                name: saved.title,
                nodeId: `question:${saved.questionId}`
              }
            : item
        )
      );
    };
    return (
      <Box sx={{ height: '100%', overflow: 'auto', p: 2 }} data-testid='question-tab'>
        <ReportEditor key={tab.id} report={draftReport} scope={draft} onCreated={promote} />
      </Box>
    );
  }
  if (isLoading || (question && running && !result)) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', height: '100%' }}>
        <CircularProgress aria-label={locales.loading} size={20} />
      </Box>
    );
  }

  if (!question) {
    return <EmptyState title={locales.question_not_found} />;
  }

  const report: ChartReport = {
    id: `question-${question.id}`,
    title: question.name,
    sql: question.sql,
    spec: question.chart,
    rows: result?.rows ?? [],
    columns: result?.columns?.map((column) => column.name) ?? Object.keys(result?.rows[0] ?? {}),
    readOnly: question.readOnly,
    shared: question.shared,
    questionId: question.id,
    params: question.params
  };

  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 2 }} data-testid='question-tab'>
      {/* Keyed so a different question starts from its own SQL and chart. */}
      <ReportEditor
        key={question.id}
        report={report}
        scope={{ database: question.database, schema: question.schema }}
      />
    </Box>
  );
}
