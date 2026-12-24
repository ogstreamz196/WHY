import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

function notifyAchievements(ids?: string[]) {
  if (!ids?.length) return;
  for (const id of ids) {
    toast.success(`🏆 Achievement unlocked: ${id.replace(/_/g, " ")}`);
  }
}

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  BookmarkPlus,
  BookmarkCheck,
  ChevronLeft,
  Shuffle,
  ChevronRight,
  Flame,
  Heart,
  Search as SearchIcon,
  Share2,
  User as UserIcon,
  X,
} from "lucide-react";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  generateAndStoreFact,
  generateWhyLayer,
  getFactChoices,
  searchOrGenerateFact,
  type Fact,
} from "@/lib/facts.functions";
import {
  addPoints,
  bumpSeen,
  cacheFact,
  getCachedRandomFact,
  getFavorites,
  getPoints,
  getSeen,
  getSeenIds,
  markSeen,
  getStreak,
  isFavorite,
  toggleFavorite,
  getInventory,
  grantLocalItem,
  STORE_CATALOG,
} from "@/lib/store";
import { rollDailyReward } from "@/lib/avatarItems";
import { BirthdayCard } from "@/components/BirthdayCard";
import { HomePlayerCard } from "@/components/HomePlayerCard";
import { AvatarFigure } from "@/components/AvatarFigure";
import { useMyAvatar } from "@/hooks/useMyAvatar";
import { AdultModeSwitch } from "@/components/AdultModeSwitch";
import { useAdultStatus } from "@/hooks/useAdultStatus";
import { WhyLogo } from "@/components/WhyLogo";
import { getFactPage, searchFacts, type PublicFact } from "@/lib/factPages.functions";
import { SITE_URL, factPath } from "@/lib/site";
import { CATEGORIES, emojiFor, gradientFor, type CategoryKey } from "@/lib/categories";
import { CosmicBackground } from "@/components/CosmicBackground";
import { BottomNav } from "@/components/BottomNav";
import { Celebration } from "@/components/Celebration";
import { ConfettiBurst } from "@/components/ConfettiBurst";
import {
  CoinGainFloaters,
  DepthMeter,
  MAX_CHAIN_DEPTH,
  ThinkingStep,
  WigglingThinker,
} from "@/components/WhyChainFx";
import { DailyChallenge } from "@/components/DailyChallenge";
import { CoinIcon } from "@/components/CoinIcon";
import { LinkGoogleBanner } from "@/components/LinkGoogleBanner";
import { isNativeApp, useIsNativeApp } from "@/lib/platform";

import { useQuery } from "@tanstack/react-query";
import { useCurrentUser } from "@/lib/auth";
import { useThrottledFlag } from "@/lib/useThrottledFlag";
import { levelFor } from "@/lib/levels";
import { DailyMission } from "@/components/DailyMission";
import { asWhyQuestion, chainTitle } from "@/lib/whyQuestion";
import { TalkingWords } from "@/components/TalkingWords";
import { LevelUpCelebration } from "@/components/LevelUpCelebration";
import { markMissionTask, type MissionTask } from "@/lib/missions.functions";
import {
  getMyProfile,
  getMyStats,
  migrateGuestData,
  recordDiscovery,
  recordDailyChallenge,
  claimChainLayerReward,
  claimDailyLoginBonus,
  toggleFavorite as toggleFavoriteServer,
  updateMyProfile,
} from "@/lib/account.functions";
import {
  resumeLastChain,
  saveChain,
  bumpCategoryInterest,
  type ChainSummary,
} from "@/lib/chains.functions";

import mascotImg from "@/assets/mascot.png";
import { DEFAULT_TITLE, seo } from "@/lib/site";
import { confirmNickname, needsNickname } from "@/lib/nickname";

export type HomeSearch = { welcome?: true; q?: string; fact?: string };

type Reaction = "like" | "love" | null;

export function WhyApp({ routeSearch }: { routeSearch: HomeSearch }) {
  const getChoices = useServerFn(getFactChoices);
  const generateNew = useServerFn(generateAndStoreFact);
  const generateLayer = useServerFn(generateWhyLayer);
  const searchOrGen = useServerFn(searchOrGenerateFact);
  const findFacts = useServerFn(searchFacts);
  const migrateGuest = useServerFn(migrateGuestData);
  const fetchProfile = useServerFn(getMyProfile);
  const fetchStats = useServerFn(getMyStats);
  const recordDailyServer = useServerFn(recordDailyChallenge);
  const claimChainReward = useServerFn(claimChainLayerReward);
  const recordDiscoveryServer = useServerFn(recordDiscovery);
  const toggleFavServer = useServerFn(toggleFavoriteServer);
  const fetchLastChain = useServerFn(resumeLastChain);
  const saveChainServer = useServerFn(saveChain);
  const bumpInterest = useServerFn(bumpCategoryInterest);
  const claimBonus = useServerFn(claimDailyLoginBonus);
  const updateProfile = useServerFn(updateMyProfile);

  const { user, isGuest } = useCurrentUser();
  const myAvatar = useMyAvatar(user?.id ?? null);
  // 18+ switch: website only, and only for accounts whose saved birthday is 18+.
  const adult = useAdultStatus(user?.id);
  const isNative = useIsNativeApp();
  const navigate = useNavigate();

  const [fact, setFact] = useState<Fact | null>(null);
  const [loading, setLoading] = useState(true);
  const showSkeleton = useThrottledFlag(loading, 180);
  const [revealed, setRevealed] = useState(false);
  // The three questions to choose from (shown while no fact is open).
  const [choices, setChoices] = useState<Fact[]>([]);
  // Typed "Ask your own why" question on the picker.
  const [askDraft, setAskDraft] = useState("");
  const [asking, setAsking] = useState(false);
  // Closest library facts when a typed question couldn't be answered.
  const [askSuggestions, setAskSuggestions] = useState<PublicFact[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryKey>("all");
  const [fav, setFav] = useState(false);
  const [reaction, setReaction] = useState<Reaction>(null);
  const [points, setPoints] = useState(0);
  const [streak, setStreak] = useState(0);
  // Day (UTC, as the server counts it) of the account's last Daily Challenge
  // win; undefined until the account has loaded.
  const [dailyDay, setDailyDay] = useState<string | null | undefined>(undefined);
  const [level, setLevel] = useState(1);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<{ points: number } | null>(null);
  const [lastChain, setLastChain] = useState<ChainSummary | null>(null);
  const [savingChain, setSavingChain] = useState(false);
  const [savedChainId, setSavedChainId] = useState<string | null>(null);
  const [bonusAvailable, setBonusAvailable] = useState(false);
  const [bonusClaiming, setBonusClaiming] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [levelUp, setLevelUp] = useState<null | { level: number; title: string }>(null);
  const guestFactCount = useRef(0);

  const missionMarkerRef = useRef<null | ((t: MissionTask, factCategory?: string) => void)>(null);
  const markMissionServer = useServerFn(markMissionTask);
  const markMission = useCallback(
    (t: MissionTask, factCategory?: string) => {
      if (missionMarkerRef.current) missionMarkerRef.current(t, factCategory);
      else if (user) {
        markMissionServer({
          data: t === "category" ? { task: t, category_key: factCategory } : { task: t },
        }).catch(() => {});
      }
    },
    [markMissionServer, user],
  );

  // Questions offered in the last few sets, so "New questions" shows new ones.
  const recentChoiceIds = useRef<string[]>([]);
  const lastMilestone = useRef<number>(0);

  const [chain, setChain] = useState<
    {
      question: string;
      answer: string;
      terminal?: boolean;
      reward_id?: string | null;
      follow_ups?: string[];
    }[]
  >([]);
  const [chainLoading, setChainLoading] = useState(false);
  const [chainConfetti, setChainConfetti] = useState(0);
  const [chainDwellKey, setChainDwellKey] = useState<string | null>(null);
  const chainRewardedRef = useRef<Set<string>>(new Set());
  // Coins actually earned per chain layer key (server- or guest-credited).
  const [chainEarned, setChainEarned] = useState<Record<string, number>>({});
  const [customWhy, setCustomWhy] = useState("");

  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<PublicFact[] | null>(null);
  const [lookingUp, setLookingUp] = useState(false);

  // Local (guest) initial hydration
  useEffect(() => {
    const p = getPoints();
    setPoints(p);
    setLevel(levelFor(p).level);
    setStreak(getStreak());
  }, []);

  // On sign-in: migrate any local guest state up to the server (once), then load
  // authoritative profile + stats from the server.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const migratedKey = `why:migrated:${user.id}`;
        if (typeof window !== "undefined" && !localStorage.getItem(migratedKey)) {
          const favs = getFavorites();
          await migrateGuest({
            data: {
              points: getPoints(),
              streak: getStreak(),
              favorite_fact_ids: favs.map((f) => f.id).slice(0, 500),
            },
          }).catch((e) => console.warn("guest migration failed", e));
          localStorage.setItem(migratedKey, "1");
        }
        const [profile, stats, last] = await Promise.all([
          fetchProfile(),
          fetchStats(),
          fetchLastChain().catch(() => null),
        ]);
        if (cancelled) return;
        const emailPrefix = user.email?.split("@")[0] ?? null;
        const rawName = profile?.display_name?.trim() ?? "";
        const hasRealNickname = !needsNickname(rawName, user.email, user.id);
        setDisplayName(rawName || emailPrefix);
        // Open the nickname overlay whenever ?welcome=1 was passed (post-OAuth)
        // OR the user genuinely has no nickname yet. Users with a real nickname
        // never see it again.
        if (routeSearch.welcome || !hasRealNickname) {
          setWelcome(true);
        }
        // Drop ?welcome=1 so a reload doesn't bring the pop-up back.
        if (routeSearch.welcome) {
          void navigate({ to: "/", search: {}, replace: true });
        }

        setPoints(stats.total_points);
        setStreak(stats.current_streak);
        setDailyDay(stats.last_daily_challenge_day);
        setLevel(levelFor(stats.total_points).level);
        setLastChain(last);
        const todayStr = new Date().toISOString().slice(0, 10);
        setBonusAvailable(stats.last_login_bonus_day !== todayStr);
      } catch (e) {
        console.warn("account load failed", e);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Keyed on the account id: the user object is replaced on every token
    // refresh, which would otherwise reload everything and reopen the welcome.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, migrateGuest, fetchProfile, fetchStats, fetchLastChain]);

  // Shared display update: level-up and every-50 milestone celebrations.
  const pointsRef = useRef(0);
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);
  const applyBalance = useCallback((prev: number, next: number) => {
    pointsRef.current = next;
    setPoints(next);
    const prevInfo = levelFor(prev);
    const nextInfo = levelFor(next);
    setLevel(nextInfo.level);
    if (nextInfo.level > prevInfo.level) {
      setLevelUp({ level: nextInfo.level, title: nextInfo.title });
      return;
    }
    // Milestones: every 50 pts (but not more than once per crossing)
    const crossed = Math.floor(next / 50) > Math.floor(prev / 50);
    if (crossed && next - lastMilestone.current >= 50) {
      lastMilestone.current = next;
      setCelebrate({ points: 50 });
    }
  }, []);

  // Guest coins live in the browser. Signed-in balances only change through
  // the server, so the counter never shows coins that don't really exist.
  const grantPoints = useCallback(
    (delta: number) => {
      if (user) return;
      const prev = getPoints();
      const next = addPoints(delta);
      applyBalance(prev, next);
    },
    [user, applyBalance],
  );

  /** Show a balance the server just returned for a signed-in user. */
  const showServerBalance = useCallback(
    (total: number) => {
      if (total === pointsRef.current) return;
      applyBalance(pointsRef.current, total);
    },
    [applyBalance],
  );

  const handleClaimBonus = useCallback(async () => {
    if (bonusClaiming || !bonusAvailable) return;
    setBonusClaiming(true);
    try {
      const res = await claimBonus();
      if (res.claimed) {
        setPoints(res.stats.total_points);
        setStreak(res.stats.current_streak);
        setLevel(levelFor(res.stats.total_points).level);
        setCelebrate({ points: res.awarded_points });
      }
      setBonusAvailable(false);
    } catch (e) {
      console.warn("bonus claim failed", e);
    } finally {
      setBonusClaiming(false);
    }
  }, [bonusAvailable, bonusClaiming, claimBonus]);

  const showFact = useCallback((f: Fact | null) => {
    setFact(f);
    // Picking or asking a question shows its answer straight away.
    setRevealed(!!f);
    setChain([]);
    setReaction(null);
    setFav(f ? isFavorite(f.id) : false);
    if (f) cacheFact(f);
  }, []);

  /** Open a fact's answer: from the three choices, search, or a typed question. */
  const openFact = useCallback(
    (f: Fact, opts?: { surprise?: boolean }) => {
      showFact(f);
      markSeen(f.id);
      bumpSeen();
      markMission("mystery");
      // "One surprise fact" means one picked from the random questions.
      if (opts?.surprise) markMission("surprise");
      if (f.category) markMission("category", f.category);
      // Coins are deferred to the 3s dwell timer (see effect below).
    },
    [showFact, markMission],
  );

  // Only the newest request may show its questions, so a slow answer never
  // replaces a newer one (for example after a quick category tap).
  const loadSeq = useRef(0);
  const loadChoices = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    showFact(null);
    try {
      const cat = category === "all" ? undefined : category;
      const seen = getSeenIds();
      let list = await getChoices({
        data: { category: cat, seenIds: seen, excludeIds: recentChoiceIds.current, count: 3 },
      });
      // Signed-in players who've seen everything get freshly written questions
      // (generateNew needs an account, so for guests this just stops).
      if (list.length < 3) {
        for (let i = list.length; i < 3; i++) {
          try {
            const extra = await generateNew({
              data: { category: cat, seenIds: [...seen, ...list.map((f) => f.id)] },
            });
            if (extra && !list.some((f) => f.id === extra.id)) list = [...list, extra];
          } catch (e) {
            console.warn(e);
            break;
          }
        }
      }
      if (list.length === 0) {
        const cached = getCachedRandomFact();
        if (cached) list = [cached];
      }
      if (seq !== loadSeq.current) return;
      setChoices(list);
      recentChoiceIds.current = [...recentChoiceIds.current, ...list.map((f) => f.id)].slice(-12);
      if (list.length === 0) setError("Couldn't load any questions. Try again.");
    } catch (err) {
      console.error(err);
      if (seq !== loadSeq.current) return;
      const cached = getCachedRandomFact();
      if (cached) {
        setChoices([cached]);
        setError("You're offline — showing a saved question.");
      } else setError("Couldn't load any questions. Try again.");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [category, generateNew, getChoices, showFact]);

  /** "Next fact": open another random question's answer straight away. */
  const [nextLoading, setNextLoading] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  const nextFact = async () => {
    if (nextLoading) return;
    setNextLoading(true);
    try {
      const cat = category === "all" ? undefined : category;
      const seen = getSeenIds();
      const exclude = [...recentChoiceIds.current, ...(fact ? [fact.id] : [])].slice(-30);
      let next: Fact | null =
        (
          await getChoices({
            data: { category: cat, seenIds: seen, excludeIds: exclude, count: 1 },
          })
        )[0] ?? null;
      if (!next) {
        // Seen everything: signed-in players get a freshly written fact.
        next = await generateNew({ data: { category: cat, seenIds: [...seen, ...exclude] } }).catch(
          () => null,
        );
      }
      if (!next || next.id === fact?.id) {
        toast("🔎 No new facts right now. Try another topic!");
        return;
      }
      recentChoiceIds.current = [...recentChoiceIds.current, next.id].slice(-12);
      openFact(next, { surprise: true });
      cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      console.warn(e);
      toast.error("📡 Couldn't load the next fact. Try again.");
    } finally {
      setNextLoading(false);
    }
  };

  /** Back to the three questions the player was choosing from. */
  const backToChoices = () => {
    showFact(null);
    setError(null);
  };

  /** "Ask your own why": find or write a kid-safe answer to a typed question. */
  const askOwnQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = askDraft.trim();
    if (q.length < 3 || asking) return;
    setAsking(true);
    setError(null);
    setAskSuggestions([]);
    try {
      const f = await searchOrGen({ data: { query: q } });
      if (f) {
        setAskDraft("");
        openFact(f);
      } else {
        // Offer the closest facts we do have instead of a dead end.
        const near = await findFacts({ data: { query: q } }).catch(() => [] as PublicFact[]);
        setAskSuggestions(near.slice(0, 3));
        setError(
          near.length
            ? "🤔 I couldn't answer that one. Maybe one of these?"
            : "🤔 I couldn't answer that one. Try asking it a different way!",
        );
      }
    } catch (err) {
      console.error(err);
      setError("📡 Couldn't reach the answer machine. Try again in a moment.");
    } finally {
      setAsking(false);
    }
  };

  // Dwell reward: only award coins (and record the discovery server-side)
  // after the user reveals the answer AND stays on it for ≥3 seconds.
  // Switching facts, collapsing, or unmounting before then cancels the reward.
  useEffect(() => {
    const id = fact?.id;
    if (!id || !revealed) return;
    const t = window.setTimeout(() => {
      grantPoints(3);
      if (user) {
        recordDiscoveryServer({ data: { fact_id: id } })
          .then((r) => {
            if (r?.stats) showServerBalance(r.stats.total_points);
            notifyAchievements(r?.newlyUnlocked);
          })
          .catch((e) => console.warn(e));
      }
    }, 3000);
    return () => window.clearTimeout(t);
  }, [fact?.id, revealed, user, grantPoints, recordDiscoveryServer, showServerBalance]);

  // Same 3-second dwell reward for each "But… Why?" chain layer.
  // Guarded by chainRewardedRef so a single dwell session can only award once
  // per chain layer, even if the effect re-runs.
  useEffect(() => {
    if (chain.length === 0) {
      setChainDwellKey(null);
      return;
    }
    const last = chain[chain.length - 1];
    if (!last?.answer) {
      setChainDwellKey(null);
      return;
    }
    const key = `${fact?.id ?? "x"}::${chain.length}`;
    // Signed-in users only earn on layers the server issued a reward for
    // (not on chains reopened from history).
    if (chainRewardedRef.current.has(key) || (user && !last.reward_id)) {
      setChainDwellKey(null);
      return;
    }
    setChainDwellKey(key);
    const t = window.setTimeout(() => {
      if (chainRewardedRef.current.has(key)) return;
      chainRewardedRef.current.add(key);
      setChainDwellKey(null);
      if (!user) {
        grantPoints(3);
        setChainEarned((m) => ({ ...m, [key]: 3 }));
        return;
      }
      if (!last.reward_id) return;
      claimChainReward({ data: { reward_id: last.reward_id } })
        .then((r) => {
          showServerBalance(r.total_points);
          if (r.awarded) setChainEarned((m) => ({ ...m, [key]: r.points }));
          else if (r.reason === "daily_cap")
            toast("🪙 You've earned all your trail coins for today — keep digging for fun!");
        })
        .catch((e) => console.warn(e));
    }, 3000);
    return () => window.clearTimeout(t);
  }, [chain.length, chain, fact?.id, user, grantPoints, claimChainReward, showServerBalance]);

  // Runs on mount too, so this is also the first load of questions.
  useEffect(() => {
    void loadChoices();
    if (user && category !== "all") {
      bumpInterest({ data: { category, delta: 1 } }).catch(() => {});
    }
  }, [category]);

  // Bump interest for a fact's own category when we discover it (signed-in only)
  useEffect(() => {
    if (!user || !fact?.category) return;
    bumpInterest({ data: { category: fact.category, delta: 1 } }).catch(() => {});
  }, [fact?.id, fact?.category, user, bumpInterest]);

  const askWhy = async (customQuestion?: string) => {
    if (!fact || chainLoading) return;
    setChainLoading(true);
    try {
      const prev = chain.flatMap((c) => [c.question, c.answer]);
      const res = await generateLayer({
        data: {
          rootQuestion: fact.question,
          previousChain: prev,
          ...(customQuestion?.trim() ? { customQuestion: customQuestion.trim() } : {}),
        },
      });
      if (!res.ok) {
        toast(
          res.reason === "rate_limited"
            ? "🧠 Whoa, curious mind! Take a little breather and dig again soon."
            : "🌀 The answer got tangled — tap But… Why? to try again.",
        );
        return;
      }
      const layer = {
        question: res.question,
        answer: res.answer,
        reward_id: res.reward_id,
        follow_ups: res.follow_ups,
      };
      const depth = chain.length + 1;
      setChain((c) => [...c, layer]);
      if (depth >= 3) markMission("chain");
      if (depth === 3) {
        setChainConfetti((n) => n + 1);
        toast.success("🧠 Deep thinker! You're 3 whys deep.");
      } else if (depth === MAX_CHAIN_DEPTH) {
        setChainConfetti((n) => n + 1);
        toast.success("🌌 Trail master! You reached the very end.");
      }
      setSavedChainId(null); // dirty
      // Coins deferred to the 3s dwell timer (see effect above) so users
      // can't farm by mashing "But… Why?" — reward only on actual reading.
    } catch (e) {
      console.warn(e);
      toast.error("📡 Couldn't reach the answer machine. Check your connection and try again.");
    } finally {
      setChainLoading(false);
    }
  };

  const handleSaveChain = async () => {
    if (!fact || chain.length === 0) return;
    if (isGuest) {
      if (!isFavorite(fact.id)) toggleFavorite(fact);
      setFav(true);
      toast.success("⭐ Saved on this device. Sign in at the top to sync across devices.");
      return;
    }
    setSavingChain(true);
    try {
      const steps = [
        { question: asWhyQuestion(fact.question), answer: fact.answer },
        ...chain.map((c) => ({ question: c.question, answer: c.answer ?? null })),
      ];
      const res = await saveChainServer({
        data: {
          title: asWhyQuestion(fact.question).slice(0, 100),
          root_fact_id: fact.id,
          steps,
        },
      });
      setSavedChainId(res.id);
      grantPoints(5);
      if (res.champion?.claimed) {
        const prev = res.champion.previous_holder_name;
        toast.success(
          prev
            ? `👑 You stole the Longest Trail crown from ${prev}! ${res.champion.value} whys.`
            : `👑 You claimed the Longest Trail crown with ${res.champion.value} whys!`,
          { duration: 6000 },
        );
      }
    } catch (e) {
      console.warn(e);
    } finally {
      setSavingChain(false);
    }
  };

  const handleShare = async () => {
    if (!fact) return;
    // Share the fact's own page: it opens with a proper preview card.
    const url = fact.code ? `${SITE_URL}${factPath(fact.question, fact.code)}` : SITE_URL;
    const text = `🤔 WHY?\n\n${asWhyQuestion(fact.question)}\n\nTap to discover.\n${url}`;
    try {
      if (navigator.share) await navigator.share({ title: "Why?", text, url });
      else {
        await navigator.clipboard.writeText(text);
        alert("Copied to clipboard!");
      }
    } catch {
      /* cancelled */
    }
  };

  const handleFav = () => {
    if (!fact) return;
    const now = toggleFavorite(fact);
    setFav(now);
    if (now) grantPoints(1);
    if (user) {
      toggleFavServer({ data: { fact_id: fact.id } }).catch((e) => console.warn(e));
    } else if (now) {
      const nudgeKey = "why:favNudgeCount";
      const count = Number(sessionStorage.getItem(nudgeKey) ?? "0") + 1;
      sessionStorage.setItem(nudgeKey, String(count));
      toast.success("Saved on this device", {
        description:
          count % 3 === 1 ? "Sign up to keep favourites across every device." : undefined,
        action:
          count % 3 === 1
            ? {
                label: "Sign up",
                onClick: () => navigate({ to: "/auth", search: { mode: "signup", redirect: "/" } }),
              }
            : undefined,
      });
    }
  };

  // Live results from the fact library while typing (no AI needed).
  useEffect(() => {
    const q = search.trim();
    if (!searchOpen || q.length < 2) {
      setResults(null);
      return;
    }
    let cancelled = false;
    // Clear the last query's matches so they don't stay listed while this one loads.
    setResults(null);
    setLookingUp(true);
    const t = window.setTimeout(() => {
      findFacts({ data: { query: q } })
        .then((r) => !cancelled && setResults(r))
        .catch(() => !cancelled && setResults([]))
        .finally(() => !cancelled && setLookingUp(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [search, searchOpen, findFacts]);

  // Arriving with ?fact=CODE (from a fact or trail page): open that answer.
  const getFact = useServerFn(getFactPage);
  useEffect(() => {
    const code = routeSearch.fact;
    if (!code) return;
    let cancelled = false;
    getFact({ data: { code } })
      .then((page) => {
        if (cancelled || !page) return;
        openFact(page.fact);
        void navigate({ to: "/", search: {}, replace: true });
      })
      .catch((e) => console.warn(e));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSearch.fact]);

  // Arriving with ?q= (e.g. from Google): open search with that question.
  useEffect(() => {
    if (!routeSearch.q) return;
    setSearch(routeSearch.q);
    setSearchOpen(true);
  }, [routeSearch.q]);

  const pickResult = (f: PublicFact) => {
    openFact(f);
    setSearch("");
    setResults(null);
    setSearchOpen(false);
  };

  const doSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = search.trim();
    if (q.length < 2) return;
    setSearching(true);
    setError(null);
    try {
      const f = await searchOrGen({ data: { query: q } });
      if (f) {
        openFact(f);
        setSearch("");
        setSearchOpen(false);
      } else setError("Couldn't find or make a fact for that. Try another question!");
    } catch (err) {
      console.error(err);
      setError("Search failed. Try again in a moment.");
    } finally {
      setSearching(false);
    }
  };

  const levelInfo = levelFor(points);
  const catGradient = gradientFor(fact?.category);

  return (
    <main className="relative min-h-[100dvh] w-full overflow-x-hidden pb-28 wide:pb-6">
      <CosmicBackground />

      <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 md:max-w-3xl wide:grid wide:max-w-6xl wide:grid-cols-[minmax(0,1fr)_330px] wide:items-start wide:gap-x-6 lg:px-8 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-x-10 2xl:grid-cols-[minmax(0,1fr)_440px] 2xl:max-w-7xl short:min-h-0">
        {isNative === false && (
          <div className="order-0 wide:col-span-2 wide:row-start-1">
            <LinkGoogleBanner />
          </div>
        )}
        {/* ── GAMIFIED HEADER ─────────────────────────────── */}
        <header className="order-0 mb-3 flex flex-col gap-2 wide:col-span-2 wide:row-start-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex shrink-0 items-center gap-1.5">
              <Link
                to="/"
                aria-label="Why? home"
                className="shrink-0 active:scale-95 transition wide:hidden"
              >
                <WhyLogo size={44} />
              </Link>
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="Search facts"
                aria-expanded={searchOpen}
                className="glass flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-foreground/90 transition active:scale-95"
              >
                {searchOpen ? <X className="h-5 w-5" /> : <SearchIcon className="h-5 w-5" />}
              </button>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              {adult.show && user && (
                <AdultModeSwitch on={!!adult.status?.mode_enabled} userId={user.id} size="sm" />
              )}
              <div className="glass flex shrink-0 items-center gap-1.5 rounded-2xl px-3 py-1.5">
                <Flame className="h-4 w-4 text-orange-400" />
                {streak > 0 ? (
                  <>
                    <span className="text-sm font-black text-white">{streak}</span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/60">
                      {streak === 1 ? "day" : "days"}
                    </span>
                  </>
                ) : (
                  <span className="text-[11px] font-bold text-white/75">Start a streak</span>
                )}
              </div>
              <Link
                to={user ? "/profile" : "/auth"}
                aria-label={user ? "Open profile" : "Sign in"}
                className="glass flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl overflow-hidden active:scale-95 transition"
              >
                {user ? (
                  <AvatarFigure
                    avatarId={myAvatar.avatarId}
                    outfit={myAvatar.outfit}
                    className="text-[1.45rem]"
                    still
                  />
                ) : (
                  <img
                    src={mascotImg}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-10 w-10 object-contain animate-float-slow"
                  />
                )}
              </Link>
              <div className="glass relative flex shrink-0 items-center gap-1.5 rounded-2xl px-3 py-1.5">
                <CoinGainFloaters value={points} />
                <CoinIcon size={16} />
                <motion.span
                  key={points}
                  initial={{ scale: 1.4, y: -4 }}
                  animate={{ scale: 1, y: 0 }}
                  className="text-sm font-black text-white"
                >
                  {points}
                </motion.span>
              </div>
            </div>
          </div>

          {/* XP bar */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-white/60">
              Lvl {level}
            </span>
            <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/10">
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ background: "var(--gradient-primary)" }}
                animate={{ width: `${levelInfo.progressPct}%` }}
                transition={{ type: "spring", stiffness: 120, damping: 20 }}
              />
            </div>
            <span className="text-[10px] font-bold text-white/60">
              {levelInfo.xpToNext === null
                ? "Max level"
                : `${levelInfo.xpToNext} ${levelInfo.xpToNext === 1 ? "coin" : "coins"} to Lvl ${level + 1}`}
            </span>
          </div>

          {/* Search sheet */}
          <AnimatePresence>
            {searchOpen && (
              <motion.form
                onSubmit={doSearch}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="glass mt-1 flex items-center gap-2 rounded-2xl p-1.5">
                  <SearchIcon className="ml-2 h-4 w-4 text-white/60" />
                  <input
                    autoFocus
                    type="search"
                    enterKeyHint="search"
                    aria-label="Search facts or ask a why question"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Why do cats purr? Try a topic too…"
                    maxLength={200}
                    className="flex-1 bg-transparent px-1 py-2 text-base text-white placeholder-white/40 outline-none [&::-webkit-search-cancel-button]:hidden"
                  />
                  <button
                    type="submit"
                    disabled={searching || search.trim().length < 2}
                    className="rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                    style={{ background: "var(--gradient-primary)" }}
                  >
                    {searching ? "…" : "Ask"}
                  </button>
                </div>
                {search.trim().length >= 2 && (
                  <div
                    className="glass mt-1.5 overflow-hidden rounded-2xl"
                    role="listbox"
                    aria-label="Matching facts"
                  >
                    {lookingUp && !results ? (
                      <p className="px-4 py-3 text-sm text-white/60">Looking…</p>
                    ) : (
                      <>
                        {(results ?? []).map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            role="option"
                            aria-selected={false}
                            onClick={() => pickResult(r)}
                            className="flex w-full items-center gap-3 border-b border-white/5 px-4 py-2.5 text-left text-sm font-bold text-white hover:bg-white/10"
                          >
                            <span aria-hidden>{emojiFor(r.category)}</span>
                            <span className="min-w-0 flex-1 truncate">
                              {asWhyQuestion(r.question)}
                            </span>
                          </button>
                        ))}
                        {results && results.length === 0 && (
                          <p className="px-4 pt-3 text-xs text-white/60">
                            No facts about that yet.
                          </p>
                        )}
                        <button
                          type="submit"
                          disabled={searching}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-black text-amber-200 hover:bg-white/10 disabled:opacity-60"
                        >
                          <span aria-hidden>✨</span>
                          <span className="min-w-0 flex-1 truncate">
                            {searching ? "Thinking…" : `Make a new fact: “${search.trim()}”`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </motion.form>
            )}
          </AnimatePresence>
          {isNative === false && <BirthdayCard userId={user?.id ?? null} />}
        </header>

        <div className="order-2 flex flex-1 flex-col wide:col-start-1 wide:row-start-3">
          {/* ── FACT CARD ───────────────────────────────────── */}
          <section ref={cardRef} className="flex flex-1 scroll-mt-3 flex-col">
            {/* Topics first: they decide which questions you get. */}
            <div className="mb-3">
              <CategoryScroller
                categories={CATEGORIES}
                activeKey={category}
                onSelect={setCategory}
              />
            </div>
            <AnimatePresence mode="wait">
              <motion.div
                key={fact?.id ?? "choices"}
                initial={{ opacity: 0, y: 20, x: 16, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, x: 0, scale: 1 }}
                exit={{ opacity: 0, y: -14, x: -16, scale: 0.97 }}
                transition={{ duration: 0.36, ease: [0.32, 0.72, 0, 1] }}
                className="relative"
              >
                {/* Category-tinted glow behind card */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute -inset-6 -z-10 rounded-[3rem] opacity-40 blur-3xl"
                  style={{ background: catGradient }}
                />
                <div className="candy-rainbow-border">
                  <article className="glass-strong relative overflow-hidden p-4 shadow-[var(--shadow-card)] sm:p-6 md:p-8 lg:p-10">
                    {/* Candy sprinkles falling behind content */}
                    <div
                      aria-hidden
                      className="pointer-events-none absolute inset-0 overflow-hidden"
                    >
                      {[
                        { left: "8%", delay: "0s", color: "#ff5fa2" },
                        { left: "22%", delay: "1.1s", color: "#ffd93d" },
                        { left: "38%", delay: "2.3s", color: "#6bd968" },
                        { left: "55%", delay: "0.6s", color: "#4ea8ff" },
                        { left: "71%", delay: "1.8s", color: "#c471ff" },
                        { left: "88%", delay: "2.9s", color: "#ff9a3c" },
                      ].map((s, i) => (
                        <span
                          key={i}
                          className="candy-sprinkle"
                          style={{
                            left: s.left,
                            background: s.color,
                            animationDelay: s.delay,
                            transform: `rotate(${i * 40}deg)`,
                          }}
                        />
                      ))}
                    </div>
                    {/* Speech-bubble tag (answer view only: the picker has its own heading) */}
                    {fact && (
                      <div className="relative mb-4 flex flex-wrap items-center gap-3 sm:mb-5">
                        <div className="candy-chip animate-fade-up inline-flex min-w-0 max-w-full items-center gap-2 rounded-full px-3 py-2 sm:px-4 sm:py-2.5">
                          <span aria-hidden className="shrink-0 text-lg">
                            🍭
                          </span>
                          <span className="truncate text-sm font-black uppercase tracking-widest sm:text-base md:text-lg">
                            Curious?
                          </span>
                        </div>
                        <span
                          className="animate-bounce-in ml-auto inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xl shadow-lg sm:h-11 sm:w-11 md:h-12 md:w-12 md:text-2xl"
                          style={{ background: catGradient }}
                          aria-label={fact?.category ?? "category"}
                        >
                          {emojiFor(fact?.category)}
                        </span>
                      </div>
                    )}

                    <AnimatePresence mode="wait" initial={false}>
                      {showSkeleton ? (
                        <motion.div
                          key="skeleton"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.2 }}
                        >
                          <FactSkeleton />
                        </motion.div>
                      ) : !fact ? (
                        <motion.div
                          key="choices"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.2 }}
                        >
                          <QuestionPicker
                            choices={choices}
                            error={error}
                            onPick={(f) => openFact(f, { surprise: true })}
                            onRetry={() => void loadChoices()}
                            askDraft={askDraft}
                            onAskDraft={setAskDraft}
                            asking={asking}
                            onAsk={askOwnQuestion}
                            suggestions={askSuggestions}
                            onShuffle={() => void loadChoices()}
                            seenIds={getSeenIds()}
                          />
                        </motion.div>
                      ) : fact ? (
                        <motion.div
                          key={`fact-${fact.id}`}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.25 }}
                        >
                          {choices.length > 0 && (
                            <button
                              type="button"
                              onClick={backToChoices}
                              className="mb-3 inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-white/85 transition hover:bg-white/20 active:scale-95"
                            >
                              <ChevronLeft className="h-4 w-4" /> Back to the questions
                            </button>
                          )}
                          <h1 className="animate-fade-up stagger-1 font-fun font-bold leading-[1.05] tracking-tight text-white text-[clamp(1.6rem,6vw,3rem)] [text-wrap:balance] break-words hyphens-auto">
                            {asWhyQuestion(fact.question)}
                          </h1>

                          <AnimatePresence initial={false} mode="wait">
                            {revealed && (
                              <motion.div
                                key="answer"
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.4 }}
                                className="mt-4 space-y-3 sm:space-y-4"
                              >
                                <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04] p-4 sm:p-5">
                                  <p className="text-[10px] font-black uppercase tracking-widest text-white/60">
                                    ✨ Answer
                                  </p>
                                  <p className="mt-2 font-fun font-medium leading-snug text-white text-[clamp(1.1rem,3.2vw,1.5rem)]">
                                    <TalkingWords text={fact.answer} />
                                  </p>
                                </div>

                                {/* ── ENDLESS "BUT… WHY?" CHAIN ── */}
                                {(chain.length > 0 || chainLoading) && (
                                  <div>
                                    <DepthMeter depth={chain.length} />
                                    <ol className="relative space-y-3 pl-9">
                                      <span
                                        aria-hidden
                                        className="absolute left-3.5 top-3 bottom-3 w-0.5 rounded-full bg-gradient-to-b from-fuchsia-500/60 via-violet-500/40 to-transparent"
                                      />
                                      <ChainStep
                                        index={0}
                                        question={asWhyQuestion(fact.question)}
                                        solved
                                      />
                                      {chain.map((layer, i) => {
                                        const isLast = i === chain.length - 1;
                                        const key = `${fact?.id ?? "x"}::${i + 1}`;
                                        const earned = chainEarned[key];
                                        const counting = isLast && chainDwellKey === key;
                                        return (
                                          <ChainStep
                                            key={i}
                                            index={i + 1}
                                            question={layer.question}
                                            answer={layer.answer}
                                            counting={counting}
                                            earned={earned}
                                          />
                                        );
                                      })}

                                      {chainLoading && <ThinkingStep />}
                                    </ol>
                                  </div>
                                )}

                                {chain.length >= MAX_CHAIN_DEPTH ? (
                                  /* End of the trail: a small win, then the next step. */
                                  <motion.div
                                    initial={{ opacity: 0, scale: 0.95 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    className="rounded-3xl border border-amber-300/30 bg-gradient-to-br from-amber-500/20 via-fuchsia-500/15 to-violet-500/20 p-4 text-center"
                                  >
                                    <p className="text-3xl" aria-hidden>
                                      🌌
                                    </p>
                                    <p className="mt-1 font-fun text-xl font-bold text-white">
                                      You went {MAX_CHAIN_DEPTH} whys deep!
                                    </p>
                                    <p className="mt-0.5 text-sm text-white/75">
                                      That's the end of this trail. Save it to read again later.
                                    </p>
                                    <div className="mt-3 grid grid-cols-2 gap-2">
                                      <button
                                        type="button"
                                        onClick={handleSaveChain}
                                        disabled={savingChain || !!savedChainId}
                                        className="rounded-full bg-white px-4 py-2.5 text-sm font-black text-violet-700 disabled:opacity-70"
                                      >
                                        {savedChainId
                                          ? "✓ Saved"
                                          : savingChain
                                            ? "Saving…"
                                            : "💖 Save trail"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void nextFact()}
                                        disabled={nextLoading}
                                        className="rounded-full px-4 py-2.5 text-sm font-black text-white disabled:opacity-60"
                                        style={{ background: "var(--gradient-primary)" }}
                                      >
                                        Next fact →
                                      </button>
                                    </div>
                                  </motion.div>
                                ) : (
                                  <motion.button
                                    type="button"
                                    onClick={() => askWhy()}
                                    disabled={
                                      chainLoading ||
                                      chain.length >= MAX_CHAIN_DEPTH ||
                                      chain[chain.length - 1]?.terminal
                                    }
                                    whileHover={{ scale: 1.03 }}
                                    whileTap={{ scale: 0.94, rotate: -1 }}
                                    className="candy-btn font-fun relative flex min-h-14 w-full items-center justify-center gap-3 overflow-hidden rounded-full px-6 py-3 text-[clamp(1.05rem,2.8vw,1.35rem)] font-bold uppercase tracking-wide text-white disabled:opacity-50"
                                  >
                                    {!chainLoading && chain.length < MAX_CHAIN_DEPTH && (
                                      <motion.span
                                        aria-hidden
                                        className="pointer-events-none absolute inset-y-0 left-0 w-1/4 -skew-x-12 bg-white/30 blur-md motion-reduce:hidden"
                                        initial={{ x: "-150%" }}
                                        animate={{ x: "450%" }}
                                        transition={{
                                          duration: 1.4,
                                          repeat: Infinity,
                                          repeatDelay: 2.8,
                                          ease: "easeInOut",
                                        }}
                                      />
                                    )}
                                    {chain.length >= MAX_CHAIN_DEPTH ? (
                                      "🌌 You've reached the end of this trail"
                                    ) : chainLoading ? (
                                      "Diving deeper…"
                                    ) : (
                                      <>
                                        <WigglingThinker />{" "}
                                        {chain.length === 0 ? "But… Why?" : "But… Why? Deeper!"}
                                      </>
                                    )}
                                  </motion.button>
                                )}

                                {fact.fun_fact && (
                                  <motion.div
                                    initial={{ opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.15 }}
                                    className="rounded-3xl border p-4"
                                    style={{
                                      background:
                                        "linear-gradient(135deg, oklch(0.28 0.10 40 / 0.3), oklch(0.30 0.14 340 / 0.3))",
                                      borderColor: "oklch(0.72 0.20 40 / 0.35)",
                                    }}
                                  >
                                    <p className="text-[10px] font-black uppercase tracking-widest text-yellow-300">
                                      ⭐ Fun fact
                                    </p>
                                    <p className="mt-1.5 font-fun font-medium leading-snug text-white/95 text-[clamp(1rem,2.6vw,1.25rem)]">
                                      {fact.fun_fact}
                                    </p>
                                  </motion.div>
                                )}

                                {/* Next fact: straight to another random question's answer */}
                                <motion.button
                                  type="button"
                                  onClick={() => void nextFact()}
                                  disabled={nextLoading}
                                  whileTap={{ scale: 0.97 }}
                                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-[clamp(1rem,2.6vw,1.2rem)] font-black uppercase tracking-wide text-white disabled:opacity-60"
                                  style={{ background: "var(--gradient-primary)" }}
                                >
                                  {nextLoading ? "Finding one…" : "Next fact"}
                                  <ArrowRight className="h-5 w-5" />
                                </motion.button>

                                {/* Discovery signals */}
                                <div className="grid grid-cols-3 gap-2">
                                  <SignalBtn
                                    active={reaction === "love"}
                                    onClick={() => {
                                      setReaction("love");
                                      if (reaction !== "love") grantPoints(1);
                                    }}
                                    tone="pink"
                                    icon={
                                      <Heart
                                        className={`h-5 w-5 ${reaction === "love" ? "fill-current" : ""}`}
                                      />
                                    }
                                    label={reaction === "love" ? "Loved" : "Love it"}
                                  />
                                  <SignalBtn
                                    active={false}
                                    onClick={handleShare}
                                    tone="cyan"
                                    icon={<Share2 className="h-5 w-5" />}
                                    label="Share"
                                  />
                                  <SignalBtn
                                    active={fav}
                                    onClick={handleFav}
                                    tone="violet"
                                    icon={
                                      fav ? (
                                        <BookmarkCheck className="h-5 w-5" />
                                      ) : (
                                        <BookmarkPlus className="h-5 w-5" />
                                      )
                                    }
                                    label={fav ? "Saved" : "Save"}
                                  />
                                </div>

                                {chain.length < MAX_CHAIN_DEPTH &&
                                  !chain[chain.length - 1]?.terminal && (
                                    <div className="space-y-2">
                                      <p className="text-center text-[10px] font-black uppercase tracking-widest text-white/50">
                                        Or pick a question
                                      </p>
                                      <div className="flex flex-wrap justify-center gap-2">
                                        {(chain[chain.length - 1]?.follow_ups?.length
                                          ? chain[chain.length - 1].follow_ups!
                                          : followUpsFor(fact.category)
                                        ).map((q) => (
                                          <button
                                            key={q}
                                            type="button"
                                            disabled={chainLoading}
                                            onClick={() => askWhy(q)}
                                            className="rounded-full border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-bold text-white/85 transition hover:bg-white/20 active:scale-95 disabled:opacity-50"
                                          >
                                            {q}
                                          </button>
                                        ))}
                                      </div>
                                      <form
                                        className="glass flex items-center gap-2 rounded-2xl p-1.5"
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          const q = customWhy.trim();
                                          if (q.length < 3 || chainLoading) return;
                                          setCustomWhy("");
                                          askWhy(q);
                                        }}
                                      >
                                        <input
                                          type="text"
                                          enterKeyHint="send"
                                          aria-label="Type your own why question"
                                          value={customWhy}
                                          onChange={(e) => setCustomWhy(e.target.value)}
                                          placeholder="Or type your own why…"
                                          maxLength={200}
                                          className="flex-1 bg-transparent px-2 py-2 text-sm text-white placeholder-white/40 outline-none"
                                        />
                                        <button
                                          type="submit"
                                          disabled={chainLoading || customWhy.trim().length < 3}
                                          className="rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                                          style={{ background: "var(--gradient-primary)" }}
                                        >
                                          Ask
                                        </button>
                                      </form>
                                    </div>
                                  )}

                                {chain.length > 0 && chain.length < MAX_CHAIN_DEPTH && (
                                  <button
                                    type="button"
                                    onClick={handleSaveChain}
                                    disabled={savingChain || !!savedChainId}
                                    className="flex w-full items-center justify-center gap-2 rounded-full border border-fuchsia-400/30 bg-fuchsia-500/10 px-5 py-3 text-xs font-black text-fuchsia-100 transition hover:bg-fuchsia-500/20 disabled:opacity-60"
                                  >
                                    {savedChainId
                                      ? "✓ Saved to Favourites"
                                      : savingChain
                                        ? "Saving…"
                                        : "💖 Save this trail"}
                                  </button>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      ) : (
                        <motion.p
                          key="empty"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="text-center text-white/70"
                        >
                          No facts yet. Tap Next!
                        </motion.p>
                      )}
                    </AnimatePresence>

                    {error && fact && (
                      <p className="mt-3 text-center text-xs text-amber-300/80">{error}</p>
                    )}
                  </article>
                </div>
              </motion.div>
            </AnimatePresence>
          </section>
        </div>

        {/* Wide screens: a sticky side column. Phones: these flow around the fact. */}
        <aside className="own-heading-sizes contents wide:sticky wide:top-4 wide:col-start-2 wide:row-start-3 wide:flex wide:max-h-[calc(100dvh-2rem)] wide:flex-col wide:overflow-y-auto wide:pb-4 wide:[scrollbar-width:none]">
          {/* Phones: the daily challenge comes straight after the questions. */}
          <div className="order-3 flex flex-col">
            {/* Daily login bonus */}
            {user && bonusAvailable && (
              <motion.button
                type="button"
                onClick={handleClaimBonus}
                disabled={bonusClaiming}
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                className="mb-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-gradient-to-r from-amber-500/20 via-orange-500/15 to-pink-500/15 px-4 py-3 text-left shadow-[0_0_24px_rgba(251,191,36,0.15)] transition disabled:opacity-60"
              >
                <span className="flex items-center gap-3">
                  <motion.span
                    animate={{ rotate: [0, -8, 8, -4, 4, 0] }}
                    transition={{ duration: 1.6, repeat: Infinity, repeatDelay: 2 }}
                    className="text-2xl"
                  >
                    🎁
                  </motion.span>
                  <span>
                    <span className="block text-sm font-black text-white">Daily login bonus</span>
                    <span className="block text-xs text-white/70">
                      Tap to claim today's curiosity reward
                    </span>
                  </span>
                </span>
                <span className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-black text-amber-200">
                  <CoinIcon className="h-3.5 w-3.5" />
                  claim
                </span>
              </motion.button>
            )}

            <DailyChallenge
              userId={user?.id ?? null}
              doneToday={
                user && dailyDay !== undefined
                  ? dailyDay === new Date().toISOString().slice(0, 10)
                  : null
              }
              onCompleted={async (r) => {
                // Guests: the win and the mystery reward stay on this device.
                const reward = rollDailyReward(getInventory(), STORE_CATALOG);
                const total = reward.kind === "coins" ? addPoints(reward.amount) : r.points;
                if (reward.kind === "item") grantLocalItem(reward.itemId);
                setStreak(r.streak);
                setPoints(total);
                setLevel(levelFor(total).level);
                setCelebrate({ points: r.pointsDelta });
                return reward;
              }}
              recordWin={
                user
                  ? async () => {
                      // Signed in: the server decides the streak, the coins and the reward.
                      const before = pointsRef.current;
                      try {
                        const res = await recordDailyServer();
                        setStreak(res.stats.current_streak);
                        setDailyDay(res.stats.last_daily_challenge_day);
                        showServerBalance(res.stats.total_points);
                        const gained = res.stats.total_points - before;
                        const rewardCoins = res.reward?.kind === "coins" ? res.reward.amount : 0;
                        if (res.awarded && gained > 0) setCelebrate({ points: gained });
                        notifyAchievements(res?.newlyUnlocked);
                        return {
                          awarded: res.awarded,
                          streak: res.stats.current_streak,
                          pointsDelta: Math.max(0, gained - rewardCoins),
                          reward: res.reward ?? null,
                        };
                      } catch (e) {
                        console.warn(e);
                        return null;
                      }
                    }
                  : undefined
              }
            />
          </div>
          <div className="order-4">
            {/* Your explorer: dressed-up avatar, quick stats and the weekly drop */}
            <HomePlayerCard
              userId={user?.id ?? null}
              name={user ? (displayName ?? "Explorer") : "Guest explorer"}
              level={level}
              streak={streak}
              points={points}
            />
          </div>
          <div className="order-5 flex flex-col">
            {/* Daily activities sit below the fact so it shows first */}
            {user ? null : (
              <GuestProgressCard
                discoveries={getSeen()}
                onSignUp={() => navigate({ to: "/auth", search: { mode: "signup" } })}
              />
            )}

            {/* Continue last favourite */}
            {user && lastChain && lastChain.step_count > 1 && (
              <Link
                to="/chain/$id"
                params={{ id: lastChain.id }}
                className="mb-3 flex items-center gap-3 rounded-2xl border border-fuchsia-400/25 bg-gradient-to-r from-fuchsia-500/15 to-violet-500/15 px-4 py-3"
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg"
                  style={{ background: "var(--gradient-primary)" }}
                >
                  🧵
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-black uppercase tracking-widest text-fuchsia-200/80">
                    Continue your favourite
                  </div>
                  <div className="truncate text-sm font-bold text-white">
                    {chainTitle(
                      lastChain.title,
                      lastChain.last_question ?? "Pick up your favourite where you left off",
                    )}
                  </div>
                  <div className="text-[10px] text-white/50">{lastChain.step_count} steps deep</div>
                </div>
                <ArrowRight className="h-4 w-4 text-white/60" />
              </Link>
            )}

            <DailyMission
              onOpenCategory={(k) => setCategory(k as CategoryKey)}
              onCelebrate={(pts, total) => {
                if (typeof total === "number" && total > 0) showServerBalance(total);
                setCelebrate({ points: pts });
              }}
              registerMarker={(fn) => {
                missionMarkerRef.current = fn;
              }}
            />

            {user && (
              <section aria-labelledby="curiosity-challenge-title">
                <h2 id="curiosity-challenge-title" className="sr-only">
                  Curiosity Challenge
                </h2>
                <Link
                  to="/quiz"
                  aria-label="Curiosity Challenge — take a quiz and climb the leaderboard"
                  className="mt-2 mb-4 flex items-center gap-3 overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-amber-500/15 via-fuchsia-500/15 to-violet-500/15 p-4 shadow-[0_0_24px_rgba(236,72,153,0.15)] transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/80"
                >
                  <span
                    aria-hidden
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-xl shadow"
                    style={{ background: "var(--gradient-primary)" }}
                  >
                    🏆
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-black uppercase tracking-widest text-amber-200/80">
                      Curiosity Challenge
                    </div>
                    <div className="truncate text-sm font-bold text-white">
                      Take a quiz · climb the leaderboard
                    </div>
                    <div className="text-[10px] text-white/50">
                      Correct +10 · Fast bonus · Perfect ×1.5
                    </div>
                  </div>
                  <ArrowRight aria-hidden className="h-4 w-4 text-white/60" />
                </Link>
              </section>
            )}
          </div>
        </aside>
      </div>

      <BottomNav />
      <ConfettiBurst trigger={chainConfetti} />
      <Celebration
        open={!!celebrate}
        points={celebrate?.points ?? 0}
        streak={streak}
        onClose={() => setCelebrate(null)}
      />
      <WelcomeOverlay
        open={welcome}
        name={displayName}
        needsName={needsNickname(displayName, user?.email, user?.id)}
        onClose={() => setWelcome(false)}
        onSubmitName={async (nickname) => {
          try {
            const updated = await updateProfile({ data: { display_name: nickname } });
            setDisplayName(updated.display_name ?? nickname);
            if (user) confirmNickname(user.id);
          } catch (e) {
            console.warn("nickname save failed", e);
            throw e;
          }
        }}
      />
      <LevelUpCelebration
        open={!!levelUp}
        level={levelUp?.level ?? 1}
        title={levelUp?.title ?? ""}
        onClose={() => setLevelUp(null)}
      />
    </main>
  );
}

// ── UI atoms ──────────────────────────────────────────────

function SignalBtn({
  active,
  onClick,
  icon,
  label,
  tone,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  tone: "pink" | "amber" | "cyan" | "violet";
}) {
  const tones: Record<string, { bg: string; ring: string; text: string }> = {
    pink: {
      bg: "oklch(0.30 0.16 340 / 0.25)",
      ring: "oklch(0.72 0.24 340)",
      text: "text-pink-300",
    },
    amber: {
      bg: "oklch(0.30 0.14 60 / 0.25)",
      ring: "oklch(0.80 0.18 80)",
      text: "text-yellow-300",
    },
    cyan: {
      bg: "oklch(0.30 0.14 200 / 0.25)",
      ring: "oklch(0.72 0.20 200)",
      text: "text-cyan-300",
    },
    violet: {
      bg: "oklch(0.30 0.14 300 / 0.25)",
      ring: "oklch(0.72 0.22 305)",
      text: "text-violet-300",
    },
  };
  const t = tones[tone];
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={{ scale: 0.9 }}
      className={`flex flex-col items-center gap-1 rounded-2xl px-2 py-2.5 text-[10px] font-black uppercase tracking-wide transition ${
        active ? `${t.text}` : "text-white/70"
      }`}
      style={{
        background: active ? t.bg : "oklch(1 0 0 / 0.05)",
        border: `1px solid ${active ? t.ring : "oklch(1 0 0 / 0.1)"}`,
      }}
    >
      {icon}
      <span>{label}</span>
    </motion.button>
  );
}

function ChainStep({
  index,
  question,
  answer,
  solved,
  counting,
  earned,
}: {
  index: number;
  question: string;
  answer?: string;
  solved?: boolean;
  counting?: boolean;
  /** Coins credited for reading this layer, once they land. */
  earned?: number;
}) {
  const rewarded = (earned ?? 0) > 0;
  return (
    <motion.li
      initial={{ opacity: 0, x: -16, scale: 0.94 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 380, damping: 24 }}
      className="relative"
    >
      <span
        className="absolute -left-9 top-0.5 flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black text-white shadow-lg"
        style={{
          background: solved
            ? "linear-gradient(135deg, oklch(0.72 0.18 155), oklch(0.72 0.22 195))"
            : "var(--gradient-primary)",
        }}
      >
        {solved ? "✓" : index}
      </span>
      <div className="relative rounded-2xl border border-white/10 bg-white/[0.04] p-3">
        {!solved && (
          // One-off glow when a new layer lands.
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-2xl motion-reduce:hidden"
            initial={{
              opacity: 0.9,
              boxShadow: "0 0 0 2px rgba(240,171,252,0.9), 0 0 28px rgba(217,70,239,0.6)",
            }}
            animate={{
              opacity: 0,
              boxShadow: "0 0 0 2px rgba(240,171,252,0), 0 0 0 rgba(217,70,239,0)",
            }}
            transition={{ duration: 1.4, ease: "easeOut" }}
          />
        )}
        <p className="font-fun font-semibold text-white text-[clamp(1.05rem,2.6vw,1.3rem)]">
          {question}
        </p>
        {answer && (
          <p className="mt-1.5 font-fun text-white/85 text-[clamp(0.95rem,2.3vw,1.15rem)]">
            {answer}
          </p>
        )}
        {answer && (counting || rewarded) && (
          <div className="mt-2.5" aria-live="polite">
            {rewarded ? (
              <motion.div
                initial={{ scale: 0.4, opacity: 0, y: 6 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 520, damping: 14 }}
                className="flex items-center gap-1.5 text-[11px] font-black text-amber-300"
              >
                <motion.span
                  aria-hidden
                  initial={{ rotateY: 0 }}
                  animate={{ rotateY: 720 }}
                  transition={{ duration: 0.8, ease: "easeOut" }}
                  className="inline-block"
                >
                  🪙
                </motion.span>
                <span>
                  +{earned} {earned === 1 ? "coin" : "coins"} earned!
                </span>
              </motion.div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-white/60">
                  <span>Keep reading…</span>
                  <span>🪙 in 3s</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <motion.div
                    key={`${index}-progress`}
                    initial={{ width: "0%" }}
                    animate={{ width: "100%" }}
                    transition={{ duration: 3, ease: "linear" }}
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 via-fuchsia-400 to-violet-500"
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </motion.li>
  );
}

/** Follow-up ideas that suit the topic, until the AI suggests ones for this answer. */
const TOPIC_FOLLOW_UPS: Record<string, string[]> = {
  animals: [
    "How do they do that?",
    "Do other animals do this too?",
    "What would happen without it?",
  ],
  space: ["How far away is it?", "How do scientists know?", "Could people go there?"],
  earth: ["What causes it?", "Does it happen everywhere?", "Has it always been like this?"],
  nature: ["How does it grow?", "Does it happen everywhere?", "What would happen without it?"],
  weather: ["What causes it?", "Does it happen everywhere?", "Can we predict it?"],
  ocean: ["How deep does it go?", "Do sea animals notice it?", "Does it happen in lakes too?"],
  body: ["How does my body do that?", "Do animals have it too?", "What if it stopped working?"],
  food: ["How is it made?", "Why does it taste like that?", "Is it good for me?"],
  history: ["Who started it?", "What was it like before?", "Do we still do it today?"],
  technology: [
    "How does it work inside?",
    "Who invented it?",
    "What will it be like in the future?",
  ],
  dinosaurs: ["How do scientists know?", "Are there animals like it today?", "What did it eat?"],
};
const DEFAULT_FOLLOW_UPS = [
  "How does it work?",
  "How do scientists know?",
  "What if it didn't happen?",
];
function followUpsFor(category: string | null | undefined): string[] {
  return (category && TOPIC_FOLLOW_UPS[category]) || DEFAULT_FOLLOW_UPS;
}

const ASK_IDEAS = ["Why is the ocean salty?", "Why do we hiccup?", "Why do we have belly buttons?"];

/**
 * The home page's starting point: three random questions to choose from,
 * plus a box to type your own why. Picking one opens its answer, and then
 * "But… Why?" keeps digging deeper.
 */
function QuestionPicker({
  choices,
  error,
  onPick,
  onRetry,
  askDraft,
  onAskDraft,
  asking,
  onAsk,
  suggestions,
  onShuffle,
  seenIds,
}: {
  choices: Fact[];
  error: string | null;
  onPick: (f: Fact) => void;
  onRetry: () => void;
  askDraft: string;
  onAskDraft: (v: string) => void;
  asking: boolean;
  onAsk: (e: React.FormEvent) => void;
  suggestions: PublicFact[];
  onShuffle: () => void;
  seenIds: string[];
}) {
  const seen = new Set(seenIds);
  return (
    <div className="relative [&_button]:scroll-mb-[112px] [&_input]:scroll-mb-[112px] wide:[&_button]:scroll-mb-4 wide:[&_input]:scroll-mb-4">
      <h1 className="animate-fade-up font-fun font-bold leading-[1.1] tracking-tight text-white text-[clamp(1.7rem,5.5vw,2.8rem)] [text-wrap:balance]">
        What do you want to find out?
      </h1>
      <p className="mt-1.5 text-sm font-semibold text-white/75 sm:text-base">
        Tap a question to see the answer. Still curious? Keep asking why!
      </p>

      {choices.length > 0 ? (
        <>
          <ul className="mt-5 space-y-3" aria-label="Questions to choose from">
            {choices.map((f, i) => {
              const read = seen.has(f.id);
              const topic = CATEGORIES.find((c) => c.key === f.category)?.label;
              return (
                <motion.li
                  key={f.id}
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: i * 0.08, type: "spring", stiffness: 320, damping: 24 }}
                >
                  <motion.button
                    type="button"
                    onClick={() => onPick(f)}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.97 }}
                    className="group flex w-full items-center gap-3 rounded-3xl border border-white/15 bg-white/[0.07] p-3.5 text-left transition hover:bg-white/[0.12] sm:p-4"
                  >
                    <span
                      aria-hidden
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-2xl shadow-lg sm:h-14 sm:w-14 sm:text-3xl"
                      style={{ background: gradientFor(f.category) }}
                    >
                      {emojiFor(f.category)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <h2 className="font-fun font-semibold leading-snug text-white text-[clamp(1.05rem,3vw,1.3rem)] [text-wrap:balance] break-words">
                        {asWhyQuestion(f.question)}
                      </h2>
                      <span className="mt-0.5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white/50">
                        {topic && <span>{topic}</span>}
                        {read && (
                          <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 normal-case tracking-normal text-emerald-200">
                            ✓ Read
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="h-6 w-6 shrink-0 text-white/50 transition group-hover:translate-x-0.5 group-hover:text-white"
                    />
                  </motion.button>
                </motion.li>
              );
            })}
          </ul>
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={onShuffle}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/20 active:scale-95"
            >
              <Shuffle aria-hidden className="h-4 w-4" /> Shuffle for 3 new questions
            </button>
          </div>
        </>
      ) : (
        <div className="mt-5 space-y-3 text-center">
          <p className="text-white/80">{error ?? "No questions yet — let's find some."}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mx-auto inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white/10 px-5 py-2 text-white transition hover:bg-white/20"
          >
            Try again
          </button>
        </div>
      )}

      {/* ── ASK YOUR OWN WHY ── */}
      <section
        aria-labelledby="ask-own-why"
        className="mt-6 rounded-3xl border border-fuchsia-300/25 bg-gradient-to-br from-fuchsia-500/15 via-violet-500/10 to-sky-500/15 p-4"
      >
        <div className="flex items-center gap-3">
          <motion.img
            src={mascotImg}
            alt=""
            loading="lazy"
            decoding="async"
            animate={asking ? { y: [0, -6, 0], rotate: [0, -6, 6, 0] } : { y: 0, rotate: 0 }}
            transition={asking ? { duration: 0.9, repeat: Infinity } : { duration: 0.2 }}
            className="h-11 w-11 shrink-0 object-contain"
          />
          <div className="min-w-0">
            <h2 id="ask-own-why" className="font-fun text-xl font-bold text-white">
              Ask your own question
            </h2>
            <p className="text-xs text-white/70">Wondering about something? Type it here.</p>
          </div>
        </div>
        <form onSubmit={onAsk} className="glass mt-3 flex items-center gap-2 rounded-2xl p-1.5">
          <input
            type="text"
            enterKeyHint="send"
            aria-label="Type your own why question"
            value={askDraft}
            onChange={(e) => onAskDraft(e.target.value)}
            placeholder="Why do cats purr?"
            maxLength={200}
            disabled={asking}
            className="min-h-[44px] min-w-0 flex-1 bg-transparent px-2 py-2 text-base text-white placeholder-white/40 outline-none"
          />
          <button
            type="submit"
            disabled={asking || askDraft.trim().length < 3}
            className="min-h-[44px] shrink-0 rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            style={{ background: "var(--gradient-primary)" }}
          >
            {asking ? "Thinking…" : "Ask"}
          </button>
        </form>
        {asking && (
          <p className="mt-2 text-sm font-semibold text-white/80" role="status">
            Looking for an answer…
          </p>
        )}
        {!asking && askDraft.trim().length === 0 && suggestions.length === 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {ASK_IDEAS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onAskDraft(q)}
                className="inline-flex min-h-[44px] items-center rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-bold text-white/85 transition hover:bg-white/20 active:scale-95"
              >
                {q}
              </button>
            ))}
          </div>
        )}
        {!asking && error && choices.length > 0 && (
          <p className="mt-2 text-sm font-semibold text-amber-200" role="status">
            {error}
          </p>
        )}
        {!asking && suggestions.length > 0 && (
          <ul className="mt-2 space-y-1.5" aria-label="Facts close to your question">
            {suggestions.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onPick(f)}
                  className="flex min-h-[44px] w-full items-center gap-2 rounded-2xl bg-white/10 px-3 py-2 text-left text-sm font-bold text-white transition hover:bg-white/20"
                >
                  <span aria-hidden>{emojiFor(f.category)}</span>
                  <span className="min-w-0 flex-1">{asWhyQuestion(f.question)}</span>
                  <ChevronRight aria-hidden className="h-4 w-4 text-white/50" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[10px] text-white/50">
          An AI helper writes a kid-friendly answer to your question.
        </p>
      </section>
    </div>
  );
}

function ShimmerBar({ className = "" }: { className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-white/[0.06] ${className}`}>
      <motion.span
        aria-hidden
        className="absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/20 to-transparent"
        animate={{ x: ["0%", "300%"] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
      />
    </div>
  );
}

function FactSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading next fact" className="space-y-3 py-4">
      <div className="mb-4 flex items-center gap-3">
        <ShimmerBar className="h-9 w-9 rounded-2xl" />
        <ShimmerBar className="h-4 w-32" />
      </div>
      <ShimmerBar className="h-8 w-11/12" />
      <ShimmerBar className="h-8 w-3/4" />
      <ShimmerBar className="h-8 w-1/2" />
      <div className="mt-6 flex flex-col items-center gap-3">
        <ShimmerBar className="h-24 w-24 rounded-full" />
        <ShimmerBar className="h-14 w-full rounded-full" />
      </div>
    </div>
  );
}

function capitalize(s: string) {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Ensure the fact question reads as a full "Why…?" question.
// Prepends "Why" (if missing) and appends a "?" (if missing).
export { asWhyQuestion } from "@/lib/whyQuestion";

function GuestProgressCard({
  discoveries,
  onSignUp,
}: {
  discoveries: number;
  onSignUp: () => void;
}) {
  return (
    <div className="mb-3 flex items-center gap-3 rounded-2xl border border-violet-400/20 bg-violet-500/10 px-4 py-3">
      <span aria-hidden className="text-xl">
        🧭
      </span>
      <p className="min-w-0 flex-1 text-xs text-white/75">
        {discoveries > 0 ? (
          <>
            You've read <span className="font-black text-white">{discoveries}</span>{" "}
            {discoveries === 1 ? "fact" : "facts"}. Sign up to keep your streak, coins and badges.
          </>
        ) : (
          "Sign up to keep your streak, coins and badges on every device."
        )}
      </p>
      <button
        type="button"
        onClick={onSignUp}
        className="min-h-[44px] shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-black text-violet-700 shadow-md transition active:scale-95"
      >
        Sign up
      </button>
    </div>
  );
}

export function WelcomeOverlay({
  open,
  name,
  needsName,
  onClose,
  onSubmitName,
}: {
  open: boolean;
  name: string | null;
  needsName?: boolean;
  onClose: () => void;
  onSubmitName?: (nickname: string) => Promise<void>;
}) {
  const [nickname, setNickname] = useState(name ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNickname(name ?? "");
      setErr(null);
    }
  }, [open, name]);

  const handleBegin = async () => {
    if (!needsName || !onSubmitName) {
      onClose();
      return;
    }
    const trimmed = nickname.trim();
    if (trimmed.length < 1 || trimmed.length > 60) {
      setErr("Nickname must be 1–60 characters.");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await onSubmitName(trimmed);
      onClose();
    } catch {
      setErr("Couldn't save nickname. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          className="overlay-scroll fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-md"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.85, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: "spring", stiffness: 220, damping: 18 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-sm overflow-hidden rounded-4xl border border-white/15 bg-gradient-to-br from-indigo-900/90 via-violet-900/90 to-fuchsia-900/90 p-6 text-center shadow-[0_0_60px_rgba(139,92,246,0.4)]"
          >
            <div className="pointer-events-none absolute inset-0 opacity-40">
              {Array.from({ length: 14 }).map((_, i) => (
                <motion.span
                  key={i}
                  initial={{ opacity: 0, y: 0, x: 0, scale: 0 }}
                  animate={{
                    opacity: [0, 1, 0],
                    y: [0, -60 - Math.random() * 40],
                    x: [(Math.random() - 0.5) * 40, (Math.random() - 0.5) * 120],
                    scale: [0, 1, 0.5],
                  }}
                  transition={{
                    duration: 2.4,
                    delay: i * 0.08,
                    repeat: Infinity,
                    repeatDelay: 0.8,
                  }}
                  className="absolute left-1/2 top-1/2 text-lg"
                >
                  {["✨", "⭐", "🌟", "💫"][i % 4]}
                </motion.span>
              ))}
            </div>
            <motion.div
              initial={{ scale: 0, rotate: -180 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 200, damping: 12, delay: 0.15 }}
              className="relative mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-3xl text-4xl shadow-[0_0_40px_rgba(251,191,36,0.5)]"
              style={{ background: "var(--gradient-primary)" }}
            >
              🎉
            </motion.div>
            <h2 className="relative font-display text-2xl font-black text-white">
              Welcome{name && !needsName ? `, ${name}` : ""}!
            </h2>
            <p className="relative mt-2 text-sm text-white/70">
              {needsName
                ? "What should we call you on your Curiosity Passport?"
                : "Your Curiosity Passport is ready. Every fact you discover, every trail you follow — it all belongs to you now."}
            </p>

            {needsName && (
              <div className="relative mt-4 text-left">
                <label
                  htmlFor="nickname"
                  className="mb-1 block text-[11px] font-black uppercase tracking-wider text-white/60"
                >
                  Your nickname
                </label>
                <input
                  id="nickname"
                  type="text"
                  autoFocus
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleBegin();
                  }}
                  maxLength={60}
                  placeholder="e.g. Curious Cat"
                  className="w-full rounded-2xl border border-white/20 bg-white/10 px-4 py-3 text-base font-bold text-white placeholder-white/40 outline-none focus:border-white/50"
                />
                {err && <p className="mt-2 text-xs font-bold text-rose-300">{err}</p>}
              </div>
            )}

            {!needsName && (
              <div className="relative mt-4 grid grid-cols-3 gap-2 text-xs">
                {[
                  { i: "🔥", l: "Streaks" },
                  { i: "🎁", l: "Bonuses" },
                  { i: "⭐", l: "Badges" },
                ].map((x) => (
                  <div key={x.l} className="rounded-2xl border border-white/10 bg-white/5 p-2">
                    <div className="text-lg">{x.i}</div>
                    <div className="mt-0.5 text-[10px] font-black uppercase tracking-wide text-white/60">
                      {x.l}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={handleBegin}
              disabled={saving}
              className="relative mt-5 w-full rounded-2xl px-4 py-3 text-sm font-black text-white shadow-[var(--shadow-glow)] transition hover:scale-[1.02] disabled:opacity-60"
              style={{ background: "var(--gradient-primary)" }}
            >
              {saving ? "Saving…" : needsName ? "Begin the journey" : "Continue the journey"}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function CategoryScroller({
  categories,
  activeKey,
  onSelect,
}: {
  categories: typeof CATEGORIES;
  activeKey: CategoryKey;
  onSelect: (key: CategoryKey) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateEdges();
    const el = scrollerRef.current;
    if (!el) return;
    el.addEventListener("scroll", updateEdges, { passive: true });
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", updateEdges);
      ro.disconnect();
    };
  }, [updateEdges]);

  const scrollBy = (dir: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: "smooth" });
  };

  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        className="-mx-4 overflow-x-auto scroll-smooth px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex gap-2.5 pb-1">
          {categories.map((c) => {
            const active = activeKey === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => onSelect(c.key)}
                className="group flex shrink-0 flex-col items-center gap-1"
                style={{ width: "clamp(3rem, 12vw, 3.75rem)" }}
              >
                <span
                  className={`flex aspect-square w-full items-center justify-center rounded-2xl shadow-lg transition ${
                    active ? "scale-110 ring-2 ring-white/60" : "opacity-80 group-hover:opacity-100"
                  }`}
                  style={{
                    background: c.gradient,
                    boxShadow: active ? `0 10px 24px -8px ${c.glow}` : undefined,
                  }}
                >
                  <span
                    className="leading-none"
                    style={{ fontSize: "clamp(1.25rem, 5vw, 1.6rem)" }}
                  >
                    {c.emoji}
                  </span>
                </span>
                <span
                  className={`w-full truncate text-center text-[10px] font-bold leading-tight ${
                    active ? "text-white" : "text-white/60"
                  }`}
                  title={c.label}
                >
                  {c.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Edge fades */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-background to-transparent transition-opacity ${
          canLeft ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background to-transparent transition-opacity ${
          canRight ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* Floating arrows — visible on hover-capable devices when overflow exists */}
      <button
        type="button"
        aria-label="Scroll categories left"
        onClick={() => scrollBy(-1)}
        className={`absolute left-0 top-[1.5rem] hidden h-[44px] w-[44px] -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-background/80 p-2 text-white shadow-lg backdrop-blur transition hover:scale-110 hover:bg-primary hover:text-primary-foreground sm:flex ${
          canLeft ? "opacity-100" : "invisible pointer-events-none opacity-0"
        }`}
      >
        <ChevronLeft className="h-5 w-5" />
      </button>
      <button
        type="button"
        aria-label="Scroll categories right"
        onClick={() => scrollBy(1)}
        className={`absolute right-0 top-[1.5rem] hidden h-[44px] w-[44px] -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-background/80 p-2 text-white shadow-lg backdrop-blur transition hover:scale-110 hover:bg-primary hover:text-primary-foreground sm:flex ${
          canRight ? "opacity-100 animate-pulse" : "invisible pointer-events-none opacity-0"
        }`}
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
