interface SectionHeaderProps {
  title: string;
  className?: string;
}

export function SectionHeader({ title, className }: SectionHeaderProps) {
  return (
    <div className={className}>
      <h2 className="text-base sm:text-lg font-semibold text-slate-900">{title}</h2>
    </div>
  );
}
