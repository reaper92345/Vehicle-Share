"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Cpu, ShoppingBag } from "lucide-react";
import { AlgorithmShowcaseModal } from "./AlgorithmShowcaseModal";
import { CART_CHANGED_EVENT, getBookingCart } from "../lib/bookingCart";

type StoredUser = {
  full_name?: string;
  name?: string;
  email?: string;
  role?: string;
  user_type?: string;
};

export default function PortalNav({ subtitle }: { subtitle?: string }) {
  const router = useRouter();
  const [user, setUser] = useState<StoredUser | null>(null);
  const [showAlgoModal, setShowAlgoModal] = useState(false);
  const [cartCount, setCartCount] = useState(0);

  useEffect(() => {
    const stored = localStorage.getItem("equipshare_user");
    if (stored) {
      try {
        setUser(JSON.parse(stored));
      } catch (_) {}
    }

    const syncCart = () => setCartCount(getBookingCart().length);
    syncCart();
    window.addEventListener(CART_CHANGED_EVENT, syncCart);
    window.addEventListener("storage", syncCart);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, syncCart);
      window.removeEventListener("storage", syncCart);
    };
  }, []);

  const role = (user?.role || user?.user_type || "").toLowerCase();
  const isOwner = ["owner", "both", "admin"].includes(role);
  const isHire = ["renter", "both", "admin"].includes(role);
  const isAdmin = role === "admin";

  const logout = () => {
    localStorage.removeItem("equipshare_token");
    localStorage.removeItem("equipshare_user");
    router.push("/");
  };

  return (
    <>
      <header className="mx-auto max-w-7xl px-6 py-6">
        <nav className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <Link href="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-700 text-lg font-bold text-white">E</div>
            <div>
              <p className="text-lg font-semibold text-slate-900">EquipShare</p>
              <p className="text-xs text-slate-500">{subtitle || "Rent heavy equipment smarter"}</p>
            </div>
          </Link>
          <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-slate-700">
            <button
              onClick={() => setShowAlgoModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 text-xs font-bold transition shadow-xs"
              title="Inspect Academic Algorithms (Haversine, Bounding Box, Overlap, Yield Pricing)"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>Algorithms</span>
            </button>
            <Link href="/equipment" className="hover:text-slate-900">Catalog</Link>
            {cartCount > 0 && (
              <Link
                href="/bookings/create?mode=cart"
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-900 transition shadow-xs"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Booking Cart ({cartCount})</span>
              </Link>
            )}
            {isHire && <Link href="/hire/dashboard" className="hover:text-slate-900">Hire dashboard</Link>}
            {isOwner && <Link href="/owner/dashboard" className="hover:text-slate-900">Lister dashboard</Link>}
            <Link href="/bookings" className="hover:text-slate-900">Bookings</Link>
            {isAdmin && <Link href="/admin/users" className="hover:text-slate-900">Admin</Link>}
            {user ? (
              <button onClick={logout} className="text-red-600 hover:underline">Logout</button>
            ) : (
              <Link href="/login" className="hover:text-slate-900">Login</Link>
            )}
          </div>
        </nav>
      </header>

      <AlgorithmShowcaseModal
        isOpen={showAlgoModal}
        onClose={() => setShowAlgoModal(false)}
      />
    </>
  );
}
