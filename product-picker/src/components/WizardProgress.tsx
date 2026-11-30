import { Check } from 'lucide-react';

export interface StepDefinition {
  step: number;
  label: string;
  shortLabel: string;
}

export const PICKER_STEPS: StepDefinition[] = [
  { step: 1, label: 'Category', shortLabel: 'Category' },
  { step: 2, label: 'About You', shortLabel: 'Profile' },
  { step: 3, label: 'Preferences', shortLabel: 'Preferences' },
  { step: 4, label: 'Your Match', shortLabel: 'Match' },
  { step: 5, label: 'Connect', shortLabel: 'Connect' },
  { step: 6, label: 'Done', shortLabel: 'Done' },
];

interface WizardProgressProps {
  currentStep: number;
  maxReachedStep: number;
  onStepSelect: (step: number) => void;
}

export function WizardProgress({
  currentStep,
  maxReachedStep,
  onStepSelect,
}: WizardProgressProps) {
  const activeDef = PICKER_STEPS.find((s) => s.step === currentStep) ?? PICKER_STEPS[0];
  const progressRatio = ((currentStep - 1) / (PICKER_STEPS.length - 1)) * 100;

  return (
    <div className="mb-7 sm:mb-9">
      {/* Desktop connected horizontal progress bar */}
      <nav aria-label="Wizard progress" className="hidden sm:block">
        <div className="relative">
          {/* Continuous subtle background track + active NBC Red fill line */}
          <div
            aria-hidden="true"
            className="absolute left-[calc(100%/12)] right-[calc(100%/12)] top-4 h-0.5 bg-[#E2E5E8]"
          >
            <div
              className="h-full bg-[#E41C23] transition-[width] duration-200"
              style={{ width: `${progressRatio}%` }}
            />
          </div>

          <ol className="relative grid grid-cols-6 gap-2">
            {PICKER_STEPS.map((item) => {
              const isActive = item.step === currentStep;
              const isCompleted = item.step < currentStep;
              const canClick = item.step <= maxReachedStep && item.step !== currentStep;

              return (
                <li key={item.step} className="flex flex-col items-center text-center">
                  <button
                    type="button"
                    disabled={!canClick}
                    onClick={() => canClick && onStepSelect(item.step)}
                    aria-current={isActive ? 'step' : undefined}
                    className={`group flex flex-col items-center gap-2 focus:outline-none ${
                      canClick ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <span
                      className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold transition-all ${
                        isActive
                          ? 'border-[#E41C23] bg-[#1D252C] text-white shadow-sm ring-4 ring-[#FCE8E9]'
                          : isCompleted
                          ? 'border-[#E41C23] bg-[#E41C23] text-white group-hover:scale-105'
                          : canClick
                          ? 'border-[#B6BEC6] bg-white text-[#1D252C] group-hover:border-[#E41C23]'
                          : 'border-[#D4D9DF] bg-white text-[#8B95A1]'
                      }`}
                    >
                      {isCompleted ? <Check className="h-4 w-4 stroke-[2.5]" /> : item.step}
                    </span>
                    <span
                      className={`text-xs font-semibold transition-colors ${
                        isActive
                          ? 'text-[#1D252C]'
                          : isCompleted
                          ? 'text-[#E41C23]'
                          : canClick
                          ? 'text-[#4A5560] group-hover:text-[#1D252C]'
                          : 'text-[#8B95A1]'
                      }`}
                    >
                      {item.shortLabel}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </nav>

      {/* Mobile compact progress bar */}
      <div className="sm:hidden">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span className="text-[#E41C23]">
            Step {currentStep} of {PICKER_STEPS.length}
          </span>
          <span className="text-[#1D252C]">{activeDef.label}</span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E5E8]">
          <div
            className="h-full rounded-full bg-[#E41C23] transition-all duration-300"
            style={{ width: `${Math.max(8, progressRatio)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
