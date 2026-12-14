import { useId, useMemo } from 'react';
import { buildColorGradeFilter, type ClipColorGrade } from '../engine/colorGrade';

export function useColorGradeFilter(grade: ClipColorGrade | undefined) {
  const reactId = useId();
  const id = 'video-grade-' + reactId.replace(/[^a-z0-9_-]/gi, '');
  const filter = useMemo(() => buildColorGradeFilter(grade), [grade]);
  if (!filter) return { url: undefined, definition: null };
  return {
    url: `url(#${id})`,
    definition: (
      <svg width="0" height="0" aria-hidden="true" className="video-grade-definitions">
        <defs>
          <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={filter.matrix} />
            <feComponentTransfer>
              <feFuncR type="table" tableValues={filter.tables[0]} />
              <feFuncG type="table" tableValues={filter.tables[1]} />
              <feFuncB type="table" tableValues={filter.tables[2]} />
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>
    ),
  };
}
