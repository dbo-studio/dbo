import type { JSX } from 'react';
import { PreviewGridStyled, PreviewMaskStyled } from './AppPreview.styled';

const HEAD = ['id', 'customer', 'city', 'total'];
const ROWS = [
  ['1042', 'Sara Lind', 'Malmö', '184.00'],
  ['1039', 'Omid Karimi', 'Tehran', '92.50'],
  ['1031', 'Ana Duarte', 'Porto', '310.20'],
  ['1027', 'Jonas Weber', 'Berlin', '47.90']
];

export default function PreviewTable({ masked }: { masked?: boolean }): JSX.Element {
  return (
    <PreviewGridStyled>
      <thead>
        <tr>
          {HEAD.map((name) => (
            <th key={name}>{name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row) => (
          <tr key={row[0]}>
            {row.map((value) => (
              <td key={value}>{masked ? <PreviewMaskStyled>{value}</PreviewMaskStyled> : value}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </PreviewGridStyled>
  );
}
