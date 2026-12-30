import type { JSX } from 'react';
import {
  ChartBarStyled,
  ChartMonthStyled,
  ChartStyled,
  PreviewCodeStyled,
  PreviewKeywordStyled,
  PreviewStringStyled,
  SceneStyled
} from './AppPreview.styled';

// Paid and refunded, as a share of the chart height.
const MONTHS = [
  [38, 14],
  [52, 22],
  [45, 12],
  [66, 26],
  [58, 18],
  [80, 24],
  [92, 30]
];

/** Theme: a query and its chart, the two places where a palette shows most. */
export default function ChartScene({ active }: { active: boolean }): JSX.Element {
  return (
    <SceneStyled columns='1fr 1fr'>
      <PreviewCodeStyled>
        <PreviewKeywordStyled>select</PreviewKeywordStyled> month,
        {'\n  '}
        <PreviewKeywordStyled>sum</PreviewKeywordStyled>(paid),
        {'\n  '}
        <PreviewKeywordStyled>sum</PreviewKeywordStyled>(refunded)
        {'\n'}
        <PreviewKeywordStyled>from</PreviewKeywordStyled> orders
        {'\n'}
        <PreviewKeywordStyled>where</PreviewKeywordStyled> year = <PreviewStringStyled>'2026'</PreviewStringStyled>
        {'\n'}
        <PreviewKeywordStyled>group by</PreviewKeywordStyled> month
      </PreviewCodeStyled>
      <ChartStyled>
        {MONTHS.map(([paid, refunded], index) => (
          <ChartMonthStyled key={paid}>
            <ChartBarStyled share={paid} grown={active} order={index} tone='primary' />
            <ChartBarStyled share={refunded} grown={active} order={index} tone='secondary' />
          </ChartMonthStyled>
        ))}
      </ChartStyled>
    </SceneStyled>
  );
}
