import {
  ArrowUpRight,
  BarChart3,
  BookOpenText,
  Database,
  Dna,
  Network,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

export interface StarterQuestion {
  id: string;
  label?: string;
  prompt: string;
}

interface ChatStarterSuggestionsProps {
  disabled?: boolean;
  heading: string;
  onSelect: (prompt: string) => void;
  questions: StarterQuestion[];
}

const suggestions: Partial<
  Record<string, { icon: LucideIcon; theme: string; badge: string }>
> = {
  causality: {
    icon: Dna,
    theme: "to-[#1976d2]/[0.065] text-blue-800 hover:border-[#1976d2]/60 dark:to-blue-950/40 dark:text-blue-300",
    badge: "bg-[#1976d2]/10 dark:bg-blue-900/60",
  },
  publications: {
    icon: BookOpenText,
    theme: "to-[#2f9d57]/[0.065] text-green-800 hover:border-[#2f9d57]/60 dark:to-green-950/40 dark:text-green-300",
    badge: "bg-[#2f9d57]/10 dark:bg-green-900/60",
  },
  traits: {
    icon: Network,
    theme: "to-[#ed9714]/[0.065] text-amber-800 hover:border-[#ed9714]/60 dark:to-amber-950/40 dark:text-amber-300",
    badge: "bg-[#ed9714]/10 dark:bg-amber-900/60",
  },
};
const defaultIcons = [Database, BarChart3, Sparkles];
const defaultThemes = [suggestions.causality, suggestions.publications, suggestions.traits];

export function ChatStarterSuggestions({
  disabled,
  heading,
  onSelect,
  questions,
}: ChatStarterSuggestionsProps) {
  return (
    <section data-ewas-welcome className="flex min-w-0 w-full items-center justify-center p-4">
      <div className="min-w-0 w-full max-w-4xl @container">
        <div className="mb-8 text-center @2xl:mb-[clamp(8rem,18svh,12rem)]">
          <div className="mb-2 text-sm font-semibold tracking-wide text-[#1769b2] dark:text-blue-300" lang="en">
            EWAS Open Platform
          </div>
          <h1 className="text-balance text-2xl font-semibold tracking-normal text-[#153d61] dark:text-foreground sm:text-3xl">
            {heading}
          </h1>
        </div>
        <div className="grid gap-3 @2xl:grid-cols-3 @2xl:gap-7 @3xl:gap-9">
          {questions.slice(0, 3).map((question, index) => {
            const style = suggestions[question.id] ?? defaultThemes[index];
            const Icon = suggestions[question.id]?.icon ?? defaultIcons[index] ?? Sparkles;
            return (
              <button
                key={question.id}
                type="button"
                disabled={disabled}
                aria-label={question.prompt}
                className={`group flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card bg-linear-155 from-card p-4 text-start shadow-xs transition-[border-color,box-shadow,translate] duration-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-safe:hover:-translate-y-0.5 @2xl:gap-4 @2xl:p-5 ${style?.theme ?? "text-foreground hover:border-foreground/25"}`}
                onClick={() => onSelect(question.prompt)}
              >
                <div className="flex items-center gap-2.5">
                  <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${style?.badge ?? "bg-muted"}`}>
                    <Icon aria-hidden="true" className="size-5" strokeWidth={1.8} />
                  </span>
                  {question.label && <span className="text-sm font-semibold">{question.label}</span>}
                  <ArrowUpRight aria-hidden="true" className="ms-auto size-4 shrink-0 opacity-60 transition-all group-hover:opacity-100 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5" />
                </div>
                <span className="text-balance text-[15px] leading-6 text-foreground [overflow-wrap:anywhere]">
                  {question.prompt}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
