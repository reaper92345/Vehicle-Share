export interface BookingCartItem {
  cartKey: string;
  equipmentId: string;
  title: string;
  category: string;
  pricePerDay: number;
  location: string;
  imageUrl?: string;
  quantity?: number;
}

const STORAGE_KEY = "equipshare_booking_cart";
export const CART_CHANGED_EVENT = "equipshare-cart-changed";

function makeCartKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getBookingCart(): BookingCartItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBookingCart(items: BookingCartItem[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

export function addToBookingCart(
  item: Omit<BookingCartItem, "cartKey">
): { added: boolean; items: BookingCartItem[]; reason?: string } {
  const current = getBookingCart();
  const maxUnits = Math.max(1, Number(item.quantity) || 1);
  const existingUnits = current.filter(
    (entry) => String(entry.equipmentId) === String(item.equipmentId)
  ).length;

  if (existingUnits >= maxUnits) {
    return {
      added: false,
      items: current,
      reason: `Maximum available units (${maxUnits}) for ${item.title} are already queued.`,
    };
  }

  const next: BookingCartItem[] = [
    ...current,
    {
      ...item,
      equipmentId: String(item.equipmentId),
      cartKey: makeCartKey(),
    },
  ];
  saveBookingCart(next);
  return { added: true, items: next };
}

export function removeFromBookingCart(cartKey: string): BookingCartItem[] {
  const next = getBookingCart().filter((entry) => entry.cartKey !== cartKey);
  saveBookingCart(next);
  return next;
}

export function clearBookingCart(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}
