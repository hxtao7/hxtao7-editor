import type { PackagingCardData } from '../types';

/** 包装卡渲染：字号使用 cqw，随容器宽度缩放，预览和预设缩略图共用 */
export function CardView({ data }: { data: PackagingCardData }) {
  const accent = { '--accent': data.accentColor } as React.CSSProperties;
  if (data.presetType === 'chapter') {
    return (
      <div className="card card-chapter" style={accent}>
        <div className="c-num">{data.primaryText}</div>
        <div className="c-body">
          <div className="c-eyebrow">{data.eyebrow}</div>
          <div className="c-title">{data.secondaryText}</div>
          <div className="c-cap">{data.captionText}</div>
        </div>
      </div>
    );
  }
  if (data.presetType === 'big_number') {
    return (
      <div className="card card-big" style={accent}>
        <div className="c-eyebrow">{data.eyebrow}</div>
        <div className="c-bigline">
          <span className="c-bignum">{data.primaryText}</span>
          <span className="c-unit">{data.secondaryText}</span>
        </div>
        <div className="c-cap">{data.captionText}</div>
      </div>
    );
  }
  return (
    <div className="card card-cost" style={accent}>
      <div className="c-cap">{data.eyebrow}</div>
      <div className="c-bigline">
        <span className="c-bignum">{data.primaryText}</span>
        <span className="c-unit">{data.secondaryText}</span>
      </div>
      <div className="c-sub">{data.captionText}</div>
      {data.badgeText && <div className="c-badge">{data.badgeText}</div>}
    </div>
  );
}
