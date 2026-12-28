import { isoDate, roundMoney, shortMonth } from "./format";
import { useWidth } from "./useWidth";
import { type Level, Water } from "./Water";

const DAYS = 150;
const AHEAD = 24;

/** A made-up account with the same rhythm as the demo bank: pay twice a month, then rent. */
function sample(): { levels: Level[]; dates: { step: number; text: string }[] } {
  const now = new Date();
  const levels: Level[] = [];
  const dates: { step: number; text: string }[] = [];
  let value = 3100;
  for (let n = 0; n < DAYS + AHEAD; n++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - DAYS + 1 + n);
    const day = date.getDate();
    if (day === 15 || day === 28) value += 1840;
    if (day === 1) {
      value -= 1250;
      dates.push({ step: n, text: shortMonth(isoDate(date)) });
    }
    value -= 34 + 22 * Math.sin(n * 1.7) + 14 * Math.cos(n * 0.6);
    const beyond = n - DAYS + 1;
    const miss = 90 * Math.sqrt(Math.max(0, beyond));
    levels.push(beyond > 0 ? { value, low: value - miss, high: value + miss } : { value });
  }
  return { levels, dates };
}

/** The balance graph with sample numbers, for people who haven't signed in. */
export function WaterPreview() {
  const [ref, width] = useWidth<HTMLDivElement>(640);
  const { levels, dates } = sample();
  // On a phone the form matters more, so the graph above it is a short one.
  const height = window.innerWidth <= 768 ? 152 : 340;
  return (
    <div className="water-preview" ref={ref} aria-hidden="true">
      <Water
        levels={levels}
        known={DAYS}
        width={width}
        height={height}
        left={64}
        label={(value) => roundMoney(value, "USD", true)}
        active={null}
        dates={dates}
      />
      <p className="on-dark">Sample balance</p>
    </div>
  );
}
