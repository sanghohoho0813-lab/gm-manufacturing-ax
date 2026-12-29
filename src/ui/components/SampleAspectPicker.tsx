'use client';
import { Check } from 'lucide-react';
import { cx } from './ui';
import { SAMPLE_ASPECTS, contradictoryAspects, type SampleAspect } from '@/domain/sampleFeedback';

/**
 * Plain-language sample evaluation choices (B-11), shared by the customer portal and the staff
 * "record the customer's evaluation" dialog so both offer exactly the same words. Large touch targets,
 * role=checkbox + aria-checked (selection is not shown by colour alone), opposites disabled.
 */
export function SampleAspectPicker({ options, value, onChange, legend }: { options: SampleAspect[]; value: SampleAspect[]; onChange: (v: SampleAspect[]) => void; legend: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[0.84rem] font-bold">{legend}</legend>
      <div className="flex flex-wrap gap-2" data-testid="sample-aspects">
        {options.map((a) => {
          const on = value.includes(a);
          const clash = !on && contradictoryAspects([...value, a]) !== null;
          return (
            <button key={a} type="button" role="checkbox" aria-checked={on} disabled={clash} onClick={() => onChange(on ? value.filter((x) => x !== a) : [...value, a])} className={cx('min-h-[44px] rounded-xl border px-3 py-2 text-left text-[0.84rem] transition-colors disabled:opacity-40', on ? 'border-primary bg-primary/10 font-bold text-primary' : 'border-line bg-raised text-ink-2 hover:bg-canvas')} data-testid={`aspect-${a}`}>
              {on && <Check className="mr-1 inline h-4 w-4" aria-hidden />}
              {SAMPLE_ASPECTS[a].label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
