import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { JSX } from 'react';
import {
  PreviewKeywordStyled,
  PreviewSqlStyled,
  PreviewStringStyled,
  PreviewTableStyled,
  PreviewTreeStyled,
  SceneStyled
} from './AppPreview.styled';
import PreviewTable from './PreviewTable';

const TABLES = ['customers', 'orders', 'payments', 'products', 'reviews'];

/** Welcome: browse and query a table. */
export default function GridScene(): JSX.Element {
  return (
    <SceneStyled>
      <PreviewTreeStyled>
        {TABLES.map((name) => (
          <PreviewTableStyled key={name} selected={name === 'orders'}>
            <CustomIcon type='grid' size='xs' />
            {name}
          </PreviewTableStyled>
        ))}
      </PreviewTreeStyled>
      <div>
        <PreviewSqlStyled>
          <PreviewKeywordStyled>select</PreviewKeywordStyled> * <PreviewKeywordStyled>from</PreviewKeywordStyled> orders{' '}
          <PreviewKeywordStyled>where</PreviewKeywordStyled> status = <PreviewStringStyled>'paid'</PreviewStringStyled>
        </PreviewSqlStyled>
        <PreviewTable />
      </div>
    </SceneStyled>
  );
}
