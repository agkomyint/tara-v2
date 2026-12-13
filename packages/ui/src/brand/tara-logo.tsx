import { cn } from "../utils";

type TaraLogoProps = {
  className?: string;
  markClassName?: string;
  showWordmark?: boolean;
};

export function TaraLogo({
  className,
  markClassName,
  showWordmark = true,
}: TaraLogoProps) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-2.5 text-[15px] font-semibold tracking-[-0.02em] text-foreground",
        className,
      )}
    >
      {/* A plain image: the app that shows it serves /brand/tara-mark.svg (web from public/, desktop from its bundle). */}
      <img
        src="/brand/tara-mark.svg"
        alt=""
        aria-hidden="true"
        width={56}
        height={56}
        className={cn("size-7 shrink-0 object-contain", markClassName)}
      />
      {showWordmark ? <span>TaraSpace</span> : null}
    </span>
  );
}
