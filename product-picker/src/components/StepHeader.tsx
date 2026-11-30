import { NbcBrandAssets } from '../types/picker';

interface StepHeaderProps {
  onLogoClick: () => void;
  brand: NbcBrandAssets;
}

export function StepHeader({ onLogoClick, brand }: StepHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E5E8] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={onLogoClick}
          className="flex items-center text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E41C23] rounded-lg cursor-pointer"
        >
          <img
            src={brand.logoPath}
            alt={brand.logoAlt}
            className="h-8 w-auto object-contain sm:h-9"
          />
        </button>
      </div>
    </header>
  );
}
