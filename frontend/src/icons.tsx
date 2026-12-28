import {
  ArrowLeftRight,
  Bus,
  Clapperboard,
  Cross,
  Hammer,
  House,
  Landmark,
  type LucideIcon,
  Percent,
  Plane,
  Scissors,
  ShoppingBag,
  Tag,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react";

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  BANK_FEES: Percent,
  ENTERTAINMENT: Clapperboard,
  FOOD_AND_DRINK: Utensils,
  GENERAL_MERCHANDISE: ShoppingBag,
  GENERAL_SERVICES: Wrench,
  GOVERNMENT_AND_NON_PROFIT: Landmark,
  HOME_IMPROVEMENT: Hammer,
  INCOME: Wallet,
  LOAN_PAYMENTS: Landmark,
  MEDICAL: Cross,
  PERSONAL_CARE: Scissors,
  RENT_AND_UTILITIES: House,
  TRANSFER: ArrowLeftRight,
  TRANSFER_IN: ArrowLeftRight,
  TRANSFER_OUT: ArrowLeftRight,
  TRANSPORTATION: Bus,
  TRAVEL: Plane,
};

/** One size and stroke everywhere, so icons line up and none shouts. */
export const ICON = { size: 18, strokeWidth: 1.75, "aria-hidden": true } as const;

export function CategoryIcon({ name }: { name: string | null }) {
  const Icon = (name && CATEGORY_ICONS[name]) || Tag;
  return (
    <span className="category-icon">
      <Icon {...ICON} />
    </span>
  );
}
