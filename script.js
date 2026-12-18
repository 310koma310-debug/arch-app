import {
  app,
  auth,
  db,
  storage
} from "./firebase.js";

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
} from "firebase/auth";

import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  deleteDoc,
  setDoc,
  updateDoc,
  query,
  where,
  serverTimestamp,
  runTransaction,
  Timestamp
} from "firebase/firestore";

import {
  ref,
  uploadBytes,
  getDownloadURL
} from "firebase/storage";

// 追加機能（出欠フォーム・通知・アカウント・写真の縮小）
import {
  loadAttendanceForms,
  resetAttendance
} from "./modules/attendance.js";

import {
  ensureMemberNumber,
  ensureNotificationDefaults,
  formatMemberNumber,
  loadStaffCount,
  setupAccount
} from "./modules/account.js";

import {
  refreshNotifications,
  resetNotifications,
  setupNotifications
} from "./modules/notifications.js";

import { resizeImage } from "./modules/image-resize.js";

setupAccount();
setupNotifications();

// ホーム画面に追加したときに使う Service Worker（本番だけ）
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("Service Worker を登録できませんでした:", error);
    });
  });
}


// ローカルにロゴ画像が無い場合も、ブランド名は読めるようにする。
// public/images/arch-logo-new.png が存在する環境では元の画像をそのまま表示。
document.querySelectorAll(".arch-logo, .auth-logo").forEach(img => {
  const showWordmark = () => {
    if (!img.isConnected) return;
    const text = document.createElement("span");
    text.className = "arch-logo-fallback";
    text.textContent = "ARCH";
    text.setAttribute("aria-label", "ARCH BSS COMMUNITY");
    img.replaceWith(text);
  };
  img.addEventListener("error", showWordmark, { once: true });
  if (img.complete && img.naturalWidth === 0) showWordmark();
});


// ========================================
// 下部メニューの画面切り替え
// ========================================

const navigationItems = document.querySelectorAll(".navigation-item");
const pages = document.querySelectorAll(".page");

navigationItems.forEach((navigationItem) => {
  navigationItem.addEventListener("click", () => {
    const targetPageId = navigationItem.dataset.page;
    const targetPage = document.getElementById(targetPageId);

    if (!targetPage) {
      console.error(`画面が見つかりません: ${targetPageId}`);
      return;
    }

    pages.forEach((page) => {
      page.classList.remove("active-page");
    });

    navigationItems.forEach((item) => {
      item.classList.remove("active");
    });

    targetPage.classList.add("active-page");
    navigationItem.classList.add("active");

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  });
});

// ========================================
// メンバー検索・絞り込み
// ========================================
const memberList =document.getElementById("member-list");
const memberSearchInput = document.getElementById("member-search");
const memberFilterButtons = document.querySelectorAll(
  ".member-filter-button"
);

const memberCount = document.getElementById("member-count");
const homeMemberCount =
  document.getElementById(
    "home-member-count"
  );
const memberEmpty = document.getElementById("member-empty");

let selectedMemberCategory = "all";

// メンバーの表示状態を更新する
function updateMemberList() {
const memberCards =
  memberList?.querySelectorAll(".member-card") ?? [];
  const searchWord =
    memberSearchInput?.value.trim().toLowerCase() ?? "";

  let visibleCount = 0;

  memberCards.forEach((memberCard) => {
    const memberCategory = memberCard.dataset.category ?? "";
    const memberSearchText = (
      memberCard.dataset.search ?? ""
    ).toLowerCase();

    const matchesCategory =
      selectedMemberCategory === "all" ||
      memberCategory === selectedMemberCategory;

    const matchesSearch =
      searchWord === "" ||
      memberSearchText.includes(searchWord);

    const shouldShow = matchesCategory && matchesSearch;

  if (shouldShow) {
  memberCard.hidden = false;
  memberCard.style.removeProperty("display");
} else {
  memberCard.hidden = true;

  memberCard.style.setProperty(
    "display",
    "none",
    "important"
  );
}

    if (shouldShow) {
      visibleCount += 1;
    }
  });

  if (memberCount) {
    memberCount.textContent = `${visibleCount}人`;
  }

  if (memberEmpty) {
    memberEmpty.hidden = visibleCount !== 0;
  }
}
// プロフィール情報からカテゴリーを判定する
function getMemberCategory(profile) {
  const tags = Array.isArray(profile.tags)
    ? profile.tags
    : [];

  const memberText = [
    ...tags,
    ...(Array.isArray(profile.genres) ? profile.genres : []),
    profile.bio || ""
  ]
    .join(" ")
    .toLowerCase();

  if (
    memberText.includes("ネイル") ||
    memberText.includes("nail")
  ) {
    return "nail";
  }

  if (
    memberText.includes("メイク") ||
    memberText.includes("makeup")
  ) {
    return "makeup";
  }

  if (
    memberText.includes("ヘア") ||
    memberText.includes("カラー") ||
    memberText.includes("ブリーチ") ||
    memberText.includes("color") ||
    memberText.includes("hair")
  ) {
    return "hair";
  }

  return "all";
}

// Firestoreのプロフィールからカードを作成する
function createMemberCard(profile) {
  const name =
    profile.name?.trim() || "名前未設定";

  const school =
    profile.school?.trim() || "学校未設定";

  const grade =
    profile.grade?.trim() || "学年未設定";

  const bio =
    profile.bio?.trim() ||
    "自己紹介文はまだ設定されていません。";

  const tags = [...new Set([
    ...(Array.isArray(profile.tags) ? profile.tags : []),
    ...(Array.isArray(profile.genres) ? profile.genres : [])
  ].map(tag => String(tag).trim()).filter(Boolean))];

  const role = "メンバー";

  const avatar =
    name.slice(-1) || "?";

  const category =
    getMemberCategory(profile);

  const memberCard =
    document.createElement("article");

  memberCard.className = "member-card";
  memberCard.dataset.category = category;
  memberCard.dataset.search = [
    name,
    school,
    grade,
    bio,
    ...tags
  ].join(" ");

  memberCard.innerHTML = `
   <div class="member-avatar">
  <img
    class="member-avatar-image"
    alt=""
    hidden
  >

  <span></span>
</div>

    <div class="member-card-content">
      <div class="member-card-top">
        <div>
          <h3></h3>
          <p></p>
        </div>

        <span class="member-role"></span>
      </div>

      <p class="member-bio"></p>

      <div class="member-tags"></div>

      <button
        type="button"
        class="member-detail-button"
      >
        プロフィールを見る
        <span>›</span>
      </button>
    </div>
  `;

 const memberAvatarImage =
  memberCard.querySelector(
    ".member-avatar-image"
  );

const memberAvatarInitial =
  memberCard.querySelector(
    ".member-avatar span"
  );

const memberProfileImageUrl =
  profile.profileImageUrl?.trim() || "";

if (
  memberProfileImageUrl &&
  memberAvatarImage
) {
  memberAvatarImage.src =
    memberProfileImageUrl;

  memberAvatarImage.alt =
    `${name}さんのプロフィール画像`;

  memberAvatarImage.hidden = false;

  if (memberAvatarInitial) {
    memberAvatarInitial.hidden = true;
  }
} else if (memberAvatarInitial) {
  memberAvatarInitial.textContent = avatar;
  memberAvatarInitial.hidden = false;
}

  memberCard.querySelector(
    ".member-card-top h3"
  ).textContent = name;

  memberCard.querySelector(
    ".member-card-top p"
  ).textContent = `${school}・${grade}`;

  memberCard.querySelector(
    ".member-role"
  ).textContent = role;

  memberCard.querySelector(
    ".member-bio"
  ).textContent = bio;

  const tagArea =
    memberCard.querySelector(".member-tags");

  tags.forEach((tag) => {
    const tagElement =
      document.createElement("span");

    tagElement.textContent = tag;
    tagArea.appendChild(tagElement);
  });

  const detailButton =
    memberCard.querySelector(
      ".member-detail-button"
    );

  detailButton.dataset.memberId =
    profile.uid || "";

  detailButton.dataset.memberAvatar =
    avatar;

detailButton.dataset.memberProfileImage =
  profile.profileImageUrl?.trim() || "";

  detailButton.dataset.memberName =
    name;

  detailButton.dataset.memberSchool =
    `${school}・${grade}`;

  detailButton.dataset.memberRole =
    role;

  detailButton.dataset.memberBio =
    bio;

  detailButton.dataset.memberTags =
    tags.join(",");

  detailButton.dataset.memberInstagram =
    profile.isInstagramPublic === true
      ? profile.instagram?.trim() || ""
      : "";
  return memberCard;
}
// Firestoreからメンバー一覧を読み込む
async function loadMembers() {
  if (!memberList) {
    return;
  }

  try {
  
const usersSnapshot = await getDocs(
  query(
    collection(db, "publicProfiles"),
    where("isProfilePublic", "==", true)
  )
);

if (homeMemberCount) {
  homeMemberCount.textContent =
    String(usersSnapshot.size);
}
    // HTMLに最初から入っている見本カードを削除
    memberList
      .querySelectorAll(".member-card")
      .forEach((card) => {
        card.remove();
      });

    usersSnapshot.forEach((userDocument) => {
      const profile = userDocument.data();

      if (profile.isProfilePublic === false) {
  return;
}

      const memberCard =
        createMemberCard({
          ...profile,
          uid: userDocument.id
        });

      if (
        memberEmpty &&
        memberEmpty.parentElement === memberList
      ) {
        memberList.insertBefore(
          memberCard,
          memberEmpty
        );
      } else {
        memberList.appendChild(memberCard);
      }
    });

    updateMemberList();
  } catch (error) {
    console.error("メンバー一覧の読み込みに失敗しました:", error);
    if (memberCount) memberCount.textContent = "取得失敗";
    if (homeMemberCount) homeMemberCount.textContent = "—";
  }
}
// 検索欄に文字を入力したとき
memberSearchInput?.addEventListener("input", () => {
  updateMemberList();
});

// カテゴリーボタンを押したとき
memberFilterButtons.forEach((filterButton) => {
  filterButton.addEventListener("click", () => {
    selectedMemberCategory =
      filterButton.dataset.memberFilter ?? "all";

    memberFilterButtons.forEach((button) => {
      button.classList.remove("active-member-filter");
    });

    filterButton.classList.add("active-member-filter");

    updateMemberList();
  });
});

// 最初の表示を整える
updateMemberList();

// ========================================
// ホーム画面のボタンから別画面へ移動
// ========================================

const pageLinkButtons = document.querySelectorAll(".page-link");

pageLinkButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const targetPageId = button.dataset.targetPage;
    const targetPage = document.getElementById(targetPageId);

    if (!targetPage) {
      console.error(`移動先が見つかりません: ${targetPageId}`);
      return;
    }

    // すべての画面を非表示にする
    pages.forEach((page) => {
      page.classList.remove("active-page");
    });

    // 下部メニューの選択状態を変更する
    navigationItems.forEach((item) => {
      const isTargetButton =
        item.dataset.page === targetPageId;

      item.classList.toggle("active", isTargetButton);
    });

    // 移動先の画面を表示する
    targetPage.classList.add("active-page");

    // ページ上部へ戻る
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  });
});

// ========================================
// 公開イベント一覧・申込・詳細モーダル
// ========================================
// events/{eventId}:
//   title, description, startAt, endAt, location, capacity (number),
//   registrationStatus: "draft" | "open" | "closed",
//   isPublished: boolean, applicationCount (number), imageUrl?, externalRegistrationUrl?
// 登録データの認可と定員管理は必ずFirestore Rules側でも検証すること。

const eventList = document.getElementById("event-list");
const homeNextEvent = document.getElementById("home-next-event");
const homeEventCount = document.getElementById("home-event-count");
const eventModal = document.getElementById("event-modal");
const eventModalBackground = document.getElementById("event-modal-background");
const eventModalClose = document.getElementById("event-modal-close");
const eventModalTitle = document.getElementById("event-modal-title");
const eventModalDescription = document.getElementById("event-modal-description");
const eventModalTime = document.getElementById("event-modal-time");
const eventModalLocation = document.getElementById("event-modal-location");
const eventModalPeople = document.getElementById("event-modal-people");
const eventJoinButton = document.getElementById("event-join-button");
const eventCache = new Map();
let currentEventId = "";
let currentEventData = null;
let eventModalRequest = 0;
let selectedEventFilter = "all";
const filterButtons = document.querySelectorAll(".filter-button");

function timestampDate(value) {
  if (value?.toDate) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  return null;
}
function formatEventDate(value, options = {month: "long", day: "numeric"}) {
  const date = timestampDate(value);
  return date ? new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo", ...options}).format(date) : "日時未定";
}
function formatEventPeriod(eventData) {
  const from = timestampDate(eventData.startAt);
  const until = timestampDate(eventData.endAt);
  if (!from) return "日時未定";
  const dateLabel = formatEventDate(from, {year:"numeric",month:"long",day:"numeric",weekday:"short"});
  const clock = d => new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit",hour12:false}).format(d);
  return dateLabel + " " + clock(from) + (until ? "〜" + clock(until) : "");
}
function setDataMessage(target, message) {
  if (!target) return;
  target.replaceChildren();
  const p = document.createElement("p");
  p.className = "data-message";
  p.textContent = message;
  target.append(p);
}
function eventIsOpen(eventData) {
  const count = Number(eventData.applicationCount);
  const capacity = Number(eventData.capacity);
  return eventData.registrationStatus === "open" &&
    Number.isInteger(capacity) && capacity > 0 &&
    Number.isInteger(count) && count >= 0 && count < capacity;
}
function eventStatusText(eventData) {
  if (eventData.registrationStatus === "draft") return "受付準備中";
  if (eventData.registrationStatus === "closed") return "受付終了";
  if (eventData.registrationStatus === "open") return eventIsOpen(eventData) ? "申込受付中" : "満員・受付停止中";
  return "受付状況未設定";
}
function makeEventCard(eventId, data, compact=false) {
  const card = document.createElement("article");
  card.className = compact ? "event-card" : "event-list-card";
  const imageWrap = document.createElement("div");
  imageWrap.className = compact ? "event-image" : "event-list-image";
  if (typeof data.imageUrl === "string" && /^https:\/\//i.test(data.imageUrl)) {
    const img = document.createElement("img");
    img.src = data.imageUrl;
    img.alt = data.title || "イベント";
    img.loading = "lazy";
    img.className = "event-main-image";
    imageWrap.append(img);
  } else {
    const icon = document.createElement("span");
    icon.textContent = "✂";
    imageWrap.append(icon);
  }
  const body = document.createElement("div");
  body.className = compact ? "event-content" : "event-list-content";
  const status = document.createElement("span");
  status.className = "event-label";
  status.textContent = eventStatusText(data);
  const title = document.createElement(compact ? "h3" : "h2");
  title.textContent = data.title || "イベント";
  const info = document.createElement("p");
  info.className = "event-summary";
  info.textContent = `${formatEventPeriod(data)}　${data.location || "場所未定"}`;
  const description = document.createElement("p");
  description.textContent = data.description || "";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "event-detail-button";
  button.dataset.eventId = eventId;
  button.textContent = "イベントを見る ›";
  body.append(status, title, info, description, button);
  card.append(imageWrap,body);
  return card;
}
function applyEventFilter() {
  if (!eventList) return;
  const now = Date.now();
  const cards = eventList.querySelectorAll(".event-list-card");
  let visible = 0;
  cards.forEach(card => {
    const data = eventCache.get(card.dataset.eventId);
    const start = timestampDate(data?.startAt)?.getTime() ?? 0;
    const finished = !!start && start < now;
    const show = selectedEventFilter === "all" ||
      (selectedEventFilter === "finished" ? finished : !finished);
    card.hidden = !show;
    if (show) visible++;
  });
  let empty = eventList.querySelector(".event-filter-empty");
  if (!visible && cards.length) {
    if (!empty) {empty=document.createElement("p"); empty.className="data-message event-filter-empty";eventList.append(empty);}
    empty.textContent = "該当するイベントはありません。";
  } else empty?.remove();
}
async function loadEvents() {
  if (!eventList) return;
  setDataMessage(eventList, "イベントを読み込み中...");
  try {
    // Queryの条件をRulesと一致させる（未公開イベントは一般会員に表示しない）。
    const snapshot = await getDocs(query(collection(db,"events"),where("isPublished","==",true)));
    const events = snapshot.docs.map(item=>({id:item.id,...item.data()}))
      .sort((a,b)=>(timestampDate(a.startAt)?.getTime()??Infinity)-(timestampDate(b.startAt)?.getTime()??Infinity));
    eventCache.clear();
    eventList.replaceChildren();
    events.forEach(event=>{eventCache.set(event.id,event);const card=makeEventCard(event.id,event);card.dataset.eventId=event.id;eventList.append(card);});
    if (!events.length) setDataMessage(eventList,"現在公開中のイベントはありません。");
    applyEventFilter();
    if (homeEventCount) {
      const now=new Date();
      const year=now.getFullYear(),month=now.getMonth();
      homeEventCount.textContent=String(events.filter(e=>{
        const start=timestampDate(e.startAt);return start&&start.getFullYear()===year&&start.getMonth()===month;
      }).length);
    }
    if (homeNextEvent) {
      homeNextEvent.replaceChildren();
      const upcoming=events.find(e=>(timestampDate(e.startAt)?.getTime()??0)>=Date.now());
      if (upcoming) homeNextEvent.append(makeEventCard(upcoming.id,upcoming,true));
      else setDataMessage(homeNextEvent,"次回のイベントは準備中です。");
    }
  } catch (error) {
    console.error("イベント一覧の取得に失敗しました:",error);
    setDataMessage(eventList,"イベント情報を読み込めませんでした。");
    if (homeNextEvent) setDataMessage(homeNextEvent,"イベント情報を読み込めませんでした。");
    if (homeEventCount) homeEventCount.textContent="—";
  }
}
filterButtons.forEach(button=>button.addEventListener("click",()=>{
  selectedEventFilter=button.dataset.filter || "all";
  filterButtons.forEach(item=>item.classList.toggle("active-filter",item===button));
  applyEventFilter();
}));
async function openEventModal(eventId) {
  if (!eventId || !eventModal) return;
  const request=++eventModalRequest;
  currentEventId=eventId;
  currentEventData=null;
  eventJoinButton.disabled=true;
  eventJoinButton.textContent="申込状況を確認中...";
  eventModal.hidden=false;
  eventModal.style.display="flex";
  document.body.classList.add("modal-open");
  try {
    const snap=await getDoc(doc(db,"events",eventId));
    if (request!==eventModalRequest) return;
    if (!snap.exists() || snap.data().isPublished!==true) throw new Error("イベントが公開されていません");
    const event={id:eventId,...snap.data()};
    currentEventData=event;
    eventCache.set(eventId,event);
    eventModalTitle.textContent=event.title || "イベント";
    eventModalDescription.textContent=event.description || "";
    eventModalTime.textContent="🕐 " + formatEventPeriod(event);
    eventModalLocation.textContent="📍 " + (event.location || "場所未定");
    eventModalPeople.textContent=`👥 ${Number(event.applicationCount)||0} / ${Number(event.capacity)||0} 人　${eventStatusText(event)}`;
    if (event.externalRegistrationUrl) {
      if (!/^https:\/\//i.test(event.externalRegistrationUrl)) throw new Error("申込先URLが無効です");
      if (!eventIsOpen(event)) {
        eventJoinButton.textContent=eventStatusText(event);
        return;
      }
      eventJoinButton.disabled=false;
      eventJoinButton.textContent="外部申込フォームへ ↗";
      return;
    }
    const user=auth.currentUser;
    if (!user) {eventJoinButton.textContent="ログインしてください";return;}
    const application=await getDoc(doc(db,"users",user.uid,"eventApplications",eventId));
    if (request!==eventModalRequest) return;
    if (application.exists()) {
      const status=application.data().status;
      eventJoinButton.textContent=status==="confirmed"?"参加確定":status==="pending"?"申込済み（確認待ち）":status==="rejected"?"見送り":"申込状況を確認してください";
    } else if (eventIsOpen(event)) {
      eventJoinButton.textContent="このイベントに申し込む";
      eventJoinButton.disabled=false;
    } else eventJoinButton.textContent=eventStatusText(event);
  } catch (error) {
    console.error("イベント詳細の取得に失敗しました:",error);
    if (request===eventModalRequest) {
      eventModalTitle.textContent="イベント情報を確認できません";
      eventJoinButton.textContent="現在申込できません";
    }
  }
}
function closeEventModal() {
  if (!eventModal) return;
  eventModalRequest++;
  eventModal.hidden=true;
  eventModal.style.display="none";
  document.body.classList.remove("modal-open");
}
function routeEventClick(event) {
  const button=event.target.closest(".event-detail-button");
  if (button?.dataset.eventId) openEventModal(button.dataset.eventId);
}
eventList?.addEventListener("click",routeEventClick);
homeNextEvent?.addEventListener("click",routeEventClick);
eventModalClose?.addEventListener("click",closeEventModal);
eventModalBackground?.addEventListener("click",closeEventModal);
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!eventModal?.hidden) closeEventModal();});

// クライアント側はトランザクションで競合を防ぐ。Firestore Rulesの認可は必須。
async function submitEventApplication(user,eventId) {
  if (!user || !eventId) throw new Error("申込に必要な情報がありません");
  const eventRef=doc(db,"events",eventId);
  const applicationRef=doc(db,"users",user.uid,"eventApplications",eventId);
  return runTransaction(db,async transaction=>{
    const eventSnap=await transaction.get(eventRef);
    const appSnap=await transaction.get(applicationRef);
    if (appSnap.exists()) return "existing";
    if (!eventSnap.exists()) throw new Error("イベントが見つかりません");
    const data=eventSnap.data();
    if (data.isPublished!==true||!eventIsOpen(data)||!!data.externalRegistrationUrl) throw new Error("受付終了または満員です");
    transaction.set(applicationRef,{
      eventId,status:"pending",eventTitle:data.title||"イベント",createdAt:serverTimestamp()
    });
    transaction.update(eventRef,{applicationCount:Number(data.applicationCount)+1});
    return "applied";
  });
}
eventJoinButton?.addEventListener("click",async()=>{
  const event=currentEventData;
  const user=auth.currentUser;
  if (!event||!currentEventId) return;
  if (event.externalRegistrationUrl) {
    if (/^https:\/\//i.test(event.externalRegistrationUrl)) window.open(event.externalRegistrationUrl,"_blank","noopener,noreferrer");
    return;
  }
  if (!user) {alert("ログインしてください。");return;}
  eventJoinButton.disabled=true;
  eventJoinButton.textContent="申込処理中...";
  try {
    const result=await submitEventApplication(user,currentEventId);
    if (result==="existing") {
      const existing=await getDoc(doc(db,"users",user.uid,"eventApplications",currentEventId));
      eventJoinButton.textContent=existing.data()?.status==="confirmed"?"参加確定":"申込済み（確認待ち）";
    } else eventJoinButton.textContent="申込済み（確認待ち）";
    await Promise.allSettled([loadMyEventApplications(user),loadEvents()]);
  } catch (error) {
    console.error("イベント申込エラー:",error);
    eventJoinButton.textContent="申込できませんでした。再度確認してください";
    // 状態が不明なら意図せず二重送信しないよう再取得を促す。
    eventJoinButton.disabled=true;
  }
});

// ========================================
// メンバー詳細モーダル
// ========================================

const memberDetailButtons = document.querySelectorAll(
  ".member-detail-button"
);

const memberModal = document.getElementById("member-modal");

const memberModalBackground = document.getElementById(
  "member-modal-background"
);

const memberModalClose = document.getElementById(
  "member-modal-close"
);
const memberModalAvatarImage =
  document.getElementById(
    "member-modal-avatar-image"
  );
const memberModalAvatar = document.getElementById(
  "member-modal-avatar"
);

const memberModalRole = document.getElementById(
  "member-modal-role"
);

const memberModalName = document.getElementById(
  "member-modal-name"
);

const memberModalSchool = document.getElementById(
  "member-modal-school"
);

const memberModalBio = document.getElementById(
  "member-modal-bio"
);

const memberModalTags = document.getElementById(
  "member-modal-tags"
);
const memberModalPortfolioGrid =
  document.getElementById(
    "member-modal-portfolio-grid"
  );

const memberModalPortfolioEmpty =
  document.getElementById(
    "member-modal-portfolio-empty"
  );
const memberModalInstagram =
  document.getElementById(
    "member-modal-instagram"
  );
// メンバー詳細を開く
function openMemberModal(button) {
  if (!memberModal) {
    return;
  }

  if (
  memberModalAvatarImage &&
  memberModalAvatar
) {
  const profileImageUrl =
    button.dataset.memberProfileImage || "";

  if (profileImageUrl) {
    memberModalAvatarImage.src =
      profileImageUrl;

    memberModalAvatarImage.alt =
      `${button.dataset.memberName || "メンバー"}さんのプロフィール画像`;

    memberModalAvatarImage.hidden = false;
    memberModalAvatar.hidden = true;
  } else {
    memberModalAvatarImage.removeAttribute(
      "src"
    );

    memberModalAvatarImage.hidden = true;
    memberModalAvatar.hidden = false;

    memberModalAvatar.textContent =
      button.dataset.memberAvatar ?? "";
  }
}

  if (memberModalRole) {
    memberModalRole.textContent =
      button.dataset.memberRole ?? "メンバー";
  }

  if (memberModalName) {
    memberModalName.textContent =
      button.dataset.memberName ?? "メンバー";
  }

  if (memberModalSchool) {
    memberModalSchool.textContent =
      button.dataset.memberSchool ?? "";
  }

  if (memberModalBio) {
    memberModalBio.textContent =
      button.dataset.memberBio ?? "";
  }

  // 得意分野タグを作成する
  if (memberModalTags) {
    memberModalTags.innerHTML = "";

    const tags = (
      button.dataset.memberTags ?? ""
    )
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag !== "");

    tags.forEach((tag) => {
      const tagElement = document.createElement("span");
      tagElement.textContent = tag;
      memberModalTags.appendChild(tagElement);
    });
  }
if (memberModalInstagram) {
  const instagram =
    (button.dataset.memberInstagram || "")
      .trim()
      .replace(/^@/, "");

  if (instagram) {
    memberModalInstagram.href =
      `https://www.instagram.com/${instagram}/`;

    memberModalInstagram.style.display = "flex";
  } else {
    memberModalInstagram.removeAttribute("href");
    memberModalInstagram.style.display = "none";
  }
}
loadMemberPortfolios(
  button.dataset.memberId || ""
);
  memberModal.removeAttribute("hidden");
  memberModal.style.display = "flex";
  document.body.classList.add("modal-open");
}

// 選択したメンバーの作品を読み込む
async function loadMemberPortfolios(memberId) {
  if (
    !memberId ||
    !memberModalPortfolioGrid ||
    !memberModalPortfolioEmpty
  ) {
    return;
  }

  memberModalPortfolioGrid.innerHTML = "";
  memberModalPortfolioEmpty.hidden = true;

  try {
    const portfoliosQuery = query(
      collection(db, "portfolios"),
      where("userId", "==", memberId)
    );

    const portfoliosSnapshot =
      await getDocs(portfoliosQuery);

    const portfolios =
      portfoliosSnapshot.docs
        .map((portfolioDocument) => ({
          id: portfolioDocument.id,
          ...portfolioDocument.data()
        }))
        .sort((portfolioA, portfolioB) => {
          const timeA =
            portfolioA.createdAt?.toMillis?.() ?? 0;

          const timeB =
            portfolioB.createdAt?.toMillis?.() ?? 0;

          return timeB - timeA;
        });

    if (portfolios.length === 0) {
      memberModalPortfolioEmpty.textContent =
        "まだ作品が投稿されていません。";

      memberModalPortfolioEmpty.hidden = false;
      return;
    }

    portfolios.forEach((portfolio) => {
      const image =
        document.createElement("img");

      image.src = portfolio.imageUrl || "";

      image.alt =
        portfolio.title || "メンバーの作品";

      image.loading = "lazy";

      image.className =
        "member-modal-portfolio-image";

     memberModalPortfolioGrid.appendChild(
  image
);
    });
  } catch (error) {
    console.error(
      "メンバー作品の読み込みに失敗しました:",
      error
    );

    memberModalPortfolioEmpty.textContent =
      "作品を読み込めませんでした。";

    memberModalPortfolioEmpty.hidden = false;
  }
}

// メンバー詳細を閉じる
function closeMemberModal() {
  if (!memberModal) {
    return;
  }

  memberModal.setAttribute("hidden", "");
  memberModal.style.display = "none";
  document.body.classList.remove("modal-open");
}

// 「プロフィールを見る」を押したとき
memberList?.addEventListener("click", (event) => {
  const button = event.target.closest(
    ".member-detail-button"
  );

  if (!button) {
    return;
  }

  currentMemberName = button.dataset.memberName ?? "";
  currentMemberId = button.dataset.memberId ?? "";
  openMemberModal(button);
  updateConnectButton();
});
  

// ×ボタンを押したとき
memberModalClose?.addEventListener("click", () => {
  closeMemberModal();
});

// 暗い背景を押したとき
memberModalBackground?.addEventListener("click", () => {
  closeMemberModal();
});

// Escキーを押したとき
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    memberModal &&
    !memberModal.hidden
  ) {
    closeMemberModal();
  }
});

// ========================================
// メンバーとのつながり機能
// ========================================

const memberConnectButton = document.getElementById(
  "member-connect-button"
);

let currentMemberName = "";
let currentMemberId = "";

// Firebaseからつながり件数を取得する
async function loadConnectionCount(user) {
  const count =
    document.getElementById(
      "profile-connections-count"
    );

  if (!count) {
    return;
  }

  if (!user) {
    count.textContent = "0";
    return;
  }

  try {
    const snapshot = await getDocs(
      collection(
        db,
        "users",
        user.uid,
        "connections"
      )
    );

    count.textContent =
      String(snapshot.size);
  } catch (error) {
    console.error(
      "つながり件数の取得に失敗しました。",
      error
    );

    count.textContent = "—";
  }
}

// Firebaseから現在のつながり状態を確認する
async function updateConnectButton() {
  const user = auth.currentUser;

  if (
    !user ||
    !memberConnectButton ||
    !currentMemberId
  ) {
    return;
  }

  if (currentMemberId === user.uid) {
    memberConnectButton.textContent =
      "自分のプロフィール";

    memberConnectButton.disabled = true;
    return;
  }

  memberConnectButton.disabled = true;
  memberConnectButton.textContent =
    "つながり状態を確認中...";

  try {
    const connectionRef = doc(
      db,
      "users",
      user.uid,
      "connections",
      currentMemberId
    );

    const connectionSnapshot =
      await getDoc(connectionRef);

    memberConnectButton.textContent =
      connectionSnapshot.exists()
        ? "つながりを解除する"
        : "このメンバーとつながる";

    memberConnectButton.disabled = false;

  } catch (error) {
    console.error(
      "つながり状態の確認に失敗しました。",
      error
    );

    memberConnectButton.textContent =
      "つながり状態を確認できませんでした";

    memberConnectButton.disabled = true;
  }
}


// つながる・解除する
memberConnectButton?.addEventListener(
  "click",
  async () => {
    const user = auth.currentUser;

    if (
      !user ||
      !currentMemberId ||
      currentMemberId === user.uid
    ) {
      return;
    }

    memberConnectButton.disabled = true;

    try {
      const connectionRef = doc(
        db,
        "users",
        user.uid,
        "connections",
        currentMemberId
      );

      const connectionSnapshot =
        await getDoc(connectionRef);

      if (connectionSnapshot.exists()) {
        await deleteDoc(connectionRef);
      } else {
        await setDoc(connectionRef, {
          targetUserId: currentMemberId,
          createdAt: serverTimestamp()
        });
      }

      await updateConnectButton();
      await loadConnectionCount(user);

    } catch (error) {
      console.error(
        "つながり情報の更新に失敗しました。",
        error
      );

      memberConnectButton.textContent =
        "更新に失敗しました";

      memberConnectButton.disabled = false;
    }
  }
);

// ========================================
// お知らせ一覧・詳細モーダル
// ========================================

const noticeList =
  document.getElementById("notice-list") ||
  document.querySelector("#notices-page .notice-card");

const homeNoticeList =
  document.getElementById("home-notice-list") ||
  document.querySelector("#home-page .notice-card");

const noticeCache = new Map();

function makeNoticeButton(id, data) {
  const button =
    document.createElement("button");

  button.type = "button";
  button.className =
    "notice-item notice-detail-button";
  button.dataset.noticeId = id;

  const icon =
    document.createElement("span");
  icon.className = "notice-icon";
  icon.textContent = "✦";

  const text =
    document.createElement("span");
  text.className = "notice-text";

  const title =
    document.createElement("strong");
  title.textContent =
    data.title || "お知らせ";

  const date =
    document.createElement("small");
  date.textContent =
    `${formatEventDate(
      data.publishedAt || data.createdAt
    )}・${data.category || "運営"}`;

  text.append(title, date);

  const arrow =
    document.createElement("span");
  arrow.textContent = "›";

  button.append(icon, text, arrow);

  return button;
}

async function loadNotices() {
  if (!noticeList && !homeNoticeList) {
    return;
  }

  try {
    const snapshot = await getDocs(
      query(
        collection(db, "notices"),
        where("isPublished", "==", true)
      )
    );

    const data = snapshot.docs
      .map((item) => ({
        id: item.id,
        ...item.data()
      }))
      .sort(
        (a, b) =>
          (
            timestampDate(
              b.publishedAt || b.createdAt
            )?.getTime() ?? 0
          ) -
          (
            timestampDate(
              a.publishedAt || a.createdAt
            )?.getTime() ?? 0
          )
      );

    noticeCache.clear();

    data.forEach((item) => {
      noticeCache.set(item.id, item);
    });

    if (noticeList) {
      noticeList.replaceChildren();

      data.forEach((item) => {
        noticeList.append(
          makeNoticeButton(
            item.id,
            item
          )
        );
      });

      if (!data.length) {
        setDataMessage(
          noticeList,
          "現在、お知らせはありません。"
        );
      }
    }

    if (homeNoticeList) {
      homeNoticeList.replaceChildren();

      data.slice(0, 3).forEach((item) => {
        homeNoticeList.append(
          makeNoticeButton(
            item.id,
            item
          )
        );
      });

      if (!data.length) {
        setDataMessage(
          homeNoticeList,
          "現在、お知らせはありません。"
        );
      }
    }
  } catch (error) {
    console.error(
      "お知らせ読み込みエラー:",
      error
    );

    if (noticeList) {
      setDataMessage(
        noticeList,
        "お知らせを読み込めませんでした。"
      );
    }

    if (homeNoticeList) {
      setDataMessage(
        homeNoticeList,
        "お知らせを読み込めませんでした。"
      );
    }
  }
}

const noticeModal =
  document.getElementById(
    "notice-modal"
  );

const noticeModalBackground =
  document.getElementById(
    "notice-modal-background"
  );

const noticeModalClose =
  document.getElementById(
    "notice-modal-close"
  );

const noticeModalCloseButton =
  document.getElementById(
    "notice-modal-close-button"
  );

const noticeModalTitle =
  document.getElementById(
    "notice-modal-title"
  );

const noticeModalDate =
  document.getElementById(
    "notice-modal-date"
  );

const noticeModalCategory =
  document.getElementById(
    "notice-modal-category"
  );

const noticeModalBody =
  document.getElementById(
    "notice-modal-body"
  );

// お知らせ詳細を開く
function openNoticeModal(button) {
  if (!noticeModal) {
    return;
  }

  const notice=noticeCache.get(button.dataset.noticeId) || null;
  if(!notice) return;
  if (noticeModalTitle) noticeModalTitle.textContent=notice.title || "お知らせ";

  if (noticeModalDate) {
    noticeModalDate.textContent =
      formatEventDate(notice.publishedAt || notice.createdAt);
  }

  if (noticeModalCategory) {
    noticeModalCategory.textContent =
      notice.category || "お知らせ";
  }

  if (noticeModalBody) {
    noticeModalBody.innerHTML = "";

    const bodyParagraph = document.createElement("p");

    bodyParagraph.textContent =
      notice.body || "お知らせの本文がありません。";

    noticeModalBody.appendChild(bodyParagraph);
  }

  noticeModal.removeAttribute("hidden");
  noticeModal.style.display = "flex";

  document.body.classList.add("modal-open");
}

// お知らせ詳細を閉じる
function closeNoticeModal() {
  if (!noticeModal) {
    return;
  }

  noticeModal.setAttribute("hidden", "");
  noticeModal.style.display = "none";

  document.body.classList.remove("modal-open");
}
// 動的に追加されるお知らせカードでも反応するようイベント委譲する。
function onNoticeListClick(event) {
  const button=event.target.closest(".notice-detail-button");
  if(button) openNoticeModal(button);
}
noticeList?.addEventListener("click",onNoticeListClick);
homeNoticeList?.addEventListener("click",onNoticeListClick);

// ×ボタンを押したとき
noticeModalClose?.addEventListener("click", () => {
  closeNoticeModal();
});

// 下の「閉じる」ボタンを押したとき
noticeModalCloseButton?.addEventListener("click", () => {
  closeNoticeModal();
});

// 暗い背景を押したとき
noticeModalBackground?.addEventListener("click", () => {
  closeNoticeModal();
});

// Escキーを押したとき
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    noticeModal &&
    !noticeModal.hidden
  ) {
    closeNoticeModal();
  }
});
// ========================================
// Firebaseログイン・新規登録
// ========================================

const authScreen = document.getElementById(
  "auth-screen"
);

const archApp = document.getElementById(
  "app"
);

const authForm = document.getElementById(
  "auth-form"
);

const authEmailInput = document.getElementById(
  "auth-email"
);

const authPasswordInput = document.getElementById(
  "auth-password"
);

const authTitle = document.getElementById(
  "auth-title"
);

const authDescription = document.getElementById(
  "auth-description"
);

const authSubmitButton = document.getElementById(
  "auth-submit-button"
);

const authSwitchButton = document.getElementById(
  "auth-switch-button"
);

const authMessage = document.getElementById(
  "auth-message"
);
const signupProfileFields = document.getElementById(
  "signup-profile-fields"
);

const signupNameInput = document.getElementById(
  "signup-name"
);

const signupSchoolInput = document.getElementById(
  "signup-school"
);

const signupGradeSelect = document.getElementById(
  "signup-grade"
);
const profileAvatarImage =
  document.getElementById(
    "profile-avatar-image"
  );
// ARCH PASS 会員証
const passAvatarImage =
  document.getElementById("pass-avatar-image");

const passAvatarInitial =
  document.getElementById("pass-avatar-initial");

const passCardName =
  document.getElementById("pass-card-name");

const passCardSchoolGrade =
  document.getElementById("pass-card-school-grade");
// ARCH PASSの興味ジャンル
const passCardGenre =
  document.getElementById("pass-card-genre");
  // ARCH PASSの会員番号
const passCardMemberNumber =
  document.getElementById(
    "pass-card-member-number"
  );

  // MY ARCH 活動履歴の表示先
const myArchActivityList =
  document.getElementById(
    "my-arch-activity-list"
  );
  // MY ARCHの活動履歴をFirebaseから取得
async function fetchMyArchActivities(user) {
  if (!user) {
    return [];
  }

  const activitiesSnapshot = await getDocs(
    collection(db, "users", user.uid, "activities")
  );

  return activitiesSnapshot.docs.map((activityDoc) => ({
    id: activityDoc.id, ...activityDoc.data()
  })).sort((a,b)=>(timestampDate(b.createdAt)?.getTime()??0)-(timestampDate(a.createdAt)?.getTime()??0));
} // ← この括弧でfetchMyArchActivitiesを終了する

// MY ARCHの活動履歴を画面に表示
async function loadMyArchActivities(user) {
  if (!user || !myArchActivityList) {
    return;
  }

  myArchActivityList.textContent =
    "活動履歴を読み込み中...";

  try {
    const activities =
      await fetchMyArchActivities(user);

    myArchActivityList.replaceChildren();

    // 活動履歴がない場合
    if (activities.length === 0) {
      const emptyMessage =
        document.createElement("p");

      emptyMessage.className =
        "my-arch-empty";

      emptyMessage.textContent =
        "活動履歴はまだありません。";

      myArchActivityList.appendChild(
        emptyMessage
      );

      return;
    }

    // 活動履歴がある場合
    activities.forEach((activity) => {
      const card =
        document.createElement("article");

      card.className =
        "my-arch-activity-card";

      const content =
        document.createElement("div");

      content.className =
        "my-arch-activity-content";

      const type =
        document.createElement("p");

      type.className =
        "my-arch-activity-type";

      type.textContent =
        activity.type || "ACTIVITY";

      const title =
        document.createElement("h3");

      title.textContent =
        activity.title || "ARCHでの活動";

      content.append(type, title);
      card.appendChild(content);

      myArchActivityList.appendChild(card);
    });

  } catch (error) {
    console.error(
      "MY ARCHの読み込みエラー:",
      error
    );

    myArchActivityList.textContent =
      "活動履歴を読み込めませんでした。";
  }
}

// ========================================
// MY EVENTS 申込イベント一覧
// ========================================

const myEventApplicationList =
  document.getElementById(
    "my-event-application-list"
  );

async function loadMyEventApplications(user) {
  const list=document.getElementById("my-event-application-list");
  const upcoming=document.getElementById("profile-upcoming-events");
  if(!user||!list) return;
  setDataMessage(list,"申込情報を読み込み中...");
  if(upcoming)setDataMessage(upcoming,"申込情報を読み込み中...");
  try {
    const snapshot=await getDocs(collection(db,"users",user.uid,"eventApplications"));
    const applications=await Promise.all(snapshot.docs.map(async applicationDoc=>{
      const data=applicationDoc.data();
      const eventId=data.eventId || applicationDoc.id;
      let event=eventCache.get(eventId);
      if(!event) {
        try {
          const eventSnapshot=await getDoc(doc(db,"events",eventId));
          if(eventSnapshot.exists()) event={id:eventId,...eventSnapshot.data()};
        } catch(error) {console.warn("関連イベントの取得に失敗:",eventId,error);}
      }
      return {id:eventId,application:data,event:event||null};
    }));
    const statusLabels={pending:"申込済み（確認待ち）",confirmed:"参加確定",rejected:"見送り",cancelled:"キャンセル済み",waitlisted:"キャンセル待ち"};
    applications.sort((a,b)=>(timestampDate(b.event?.startAt||b.application.createdAt)?.getTime()??0)-(timestampDate(a.event?.startAt||a.application.createdAt)?.getTime()??0));
    list.replaceChildren();
    if(!applications.length)setDataMessage(list,"申し込んだイベントはまだありません。");
    for(const item of applications) {
      const card=document.createElement("article");card.className="my-arch-activity-card";
      const content=document.createElement("div");content.className="my-arch-activity-content";
      const title=document.createElement("h3");title.textContent=item.event?.title || item.application.eventTitle || "公開終了したイベント";
      const status=document.createElement("p");status.className="my-arch-activity-type";status.textContent=statusLabels[item.application.status]||"申込状況を確認してください";
      const date=document.createElement("p");date.className="my-arch-activity-date";
      date.textContent=item.event ? formatEventPeriod(item.event) : "日時情報なし";
      content.append(title,status,date);card.append(content);list.append(card);
    }
    if(upcoming) {
      upcoming.replaceChildren();
      const future=applications.filter(item=>item.application.status==="confirmed" && (timestampDate(item.event?.startAt)?.getTime()??0)>=Date.now())
        .sort((a,b)=>timestampDate(a.event.startAt).getTime()-timestampDate(b.event.startAt).getTime());
      if(!future.length) setDataMessage(upcoming,"参加予定のイベントはありません。");
      else future.forEach(item=>{
        const card=document.createElement("article");card.className="profile-event-card";
        const details=document.createElement("div");details.className="profile-event-content";
        const label=document.createElement("span");label.className="profile-event-label";label.textContent="参加確定";
        const title=document.createElement("h3");title.textContent=item.event.title || "イベント";
        const date=document.createElement("p");date.textContent=`${formatEventPeriod(item.event)}・${item.event.location||"場所未定"}`;
        details.append(label,title,date);card.append(details);upcoming.append(card);
      });
    }
    const count=document.getElementById("profile-events-count");
    if(count)count.textContent=String(applications.filter(item=>item.application.status==="confirmed").length);
  } catch(error){
    console.error("MY EVENTSの読み込みエラー:",error);
    setDataMessage(list,"申込情報を読み込めませんでした。");
    if(upcoming)setDataMessage(upcoming,"申込情報を読み込めませんでした。");
  }
}

const profileAvatarInitial =
  document.getElementById(
    "profile-avatar-initial"
  );

const profileDisplayName =
  document.getElementById(
    "profile-display-name"
  );

const profileSchoolGrade =
  document.getElementById(
    "profile-school-grade"
  );

  const profileRole =
  document.getElementById(
    "profile-role"
  );

  const profileBio =
  document.getElementById(
    "profile-bio"
  );

  const profileEditButtons =
  document.querySelectorAll(
    ".profile-edit-button"
  );

const profileEditModal =
  document.getElementById(
    "profile-edit-modal"
  );

const profileEditBackground =
  document.getElementById(
    "profile-edit-background"
  );

const profileEditClose =
  document.getElementById(
    "profile-edit-close"
  );

const profileEditForm =
  document.getElementById(
    "profile-edit-form"
  );
const profileEditImage =
  document.getElementById(
    "profile-edit-image"
  );

const profileEditImageButton =
  document.getElementById(
    "profile-edit-image-button"
  );

const profileEditImagePreview =
  document.getElementById(
    "profile-edit-image-preview"
  );
const profileEditName =
  document.getElementById(
    "profile-edit-name"
  );

const profileEditSchool =
  document.getElementById(
    "profile-edit-school"
  );

const profileEditGrade =
  document.getElementById(
    "profile-edit-grade"
  );
const profileEditGraduationYear =
  document.getElementById(
    "profile-edit-graduation-year"
  );
const profileEditBio =
  document.getElementById(
    "profile-edit-bio"
  );

  const profileEditInstagram =
  document.getElementById(
    "profile-edit-instagram"
  );

const profileInstagramLink =
  document.getElementById(
    "profile-instagram-link"
  );


  

const profileEditMessage =
  document.getElementById(
    "profile-edit-message"
  );
  const notificationSettingsButton =
  document.getElementById(
    "notification-settings-button"
  );

const notificationSettingsModal =
  document.getElementById(
    "notification-settings-modal"
  );

const notificationSettingsBackground =
  document.getElementById(
    "notification-settings-background"
  );

const notificationSettingsClose =
  document.getElementById(
    "notification-settings-close"
  );

  const noticeNotificationToggle =
  document.getElementById(
    "notice-notification-toggle"
  );

const eventNotificationToggle =
  document.getElementById(
    "event-notification-toggle"
  );

const memberNotificationToggle =
  document.getElementById(
    "member-notification-toggle"
  );
  const appSettingsButton =
  document.getElementById(
    "app-settings-button"
  );

const appSettingsModal =
  document.getElementById(
    "app-settings-modal"
  );

const appSettingsBackground =
  document.getElementById(
    "app-settings-background"
  );

const appSettingsClose =
  document.getElementById(
    "app-settings-close"
  );

  const profilePublicToggle =
  document.getElementById(
    "profile-public-toggle"
  );

  const instagramPublicToggle =
  document.getElementById(
    "instagram-public-toggle"
  );

 function openNotificationSettings() {
  if (!notificationSettingsModal) {
    console.error(
      "通知設定モーダルが見つかりません"
    );

    return;
  }

  notificationSettingsModal.removeAttribute(
    "hidden"
  );

  notificationSettingsModal.style.display =
    "flex";

  document.body.classList.add(
    "modal-open"
  );
}

function closeNotificationSettings() {
  if (!notificationSettingsModal) {
    return;
  }

  notificationSettingsModal.setAttribute(
    "hidden",
    ""
  );

  notificationSettingsModal.style.display =
    "none";

  document.body.classList.remove(
    "modal-open"
  );
}

notificationSettingsButton?.addEventListener(
  "click",
  openNotificationSettings
);

notificationSettingsClose?.addEventListener(
  "click",
  closeNotificationSettings
);

notificationSettingsBackground?.addEventListener(
  "click",
  closeNotificationSettings
);
async function saveNotificationSetting(
  toggle,
  fieldName
) {
  const user = auth.currentUser;

  if (!user || !toggle) {
    return;
  }

  const newSetting = toggle.checked;
  toggle.disabled = true;

  try {
    await setDoc(
      doc(db, "users", user.uid),
      {
        [fieldName]: newSetting,
        updatedAt: serverTimestamp()
      },
      {
        merge: true
      }
    );

  } catch (error) {
    console.error(
      `${fieldName}の保存に失敗しました:`,
      error
    );

    toggle.checked = !newSetting;
  } finally {
    toggle.disabled = false;
    // 通知ベルの数え方を、新しい設定で数え直す
    document.dispatchEvent(
      new CustomEvent("arch:notification-settings-changed")
    );
  }
}

noticeNotificationToggle?.addEventListener(
  "change",
  () => {
    saveNotificationSetting(
      noticeNotificationToggle,
      "noticeNotifications"
    );
  }
);

eventNotificationToggle?.addEventListener(
  "change",
  () => {
    saveNotificationSetting(
      eventNotificationToggle,
      "eventNotifications"
    );
  }
);

memberNotificationToggle?.addEventListener(
  "change",
  () => {
    saveNotificationSetting(
      memberNotificationToggle,
      "memberNotifications"
    );
  }
);
function openAppSettings() {
  if (!appSettingsModal) {
    console.error(
      "アプリ設定モーダルが見つかりません"
    );

    return;
  }

  appSettingsModal.removeAttribute(
    "hidden"
  );

  appSettingsModal.style.display =
    "flex";

  document.body.classList.add(
    "modal-open"
  );
}

function closeAppSettings() {
  if (!appSettingsModal) {
    return;
  }

  appSettingsModal.setAttribute(
    "hidden",
    ""
  );

  appSettingsModal.style.display =
    "none";

  document.body.classList.remove(
    "modal-open"
  );
}

appSettingsButton?.addEventListener(
  "click",
  openAppSettings
);

appSettingsClose?.addEventListener(
  "click",
  closeAppSettings
);

appSettingsBackground?.addEventListener(
  "click",
  closeAppSettings
);
document.getElementById("logout-button")?.addEventListener("click",async()=>{
  try {
    await signOut(auth);
    closeAppSettings();
    resetAdminEventForm();
    closeAdminEventModal();
  }catch(error){console.error("ログアウトに失敗:",error);alert("ログアウトできませんでした。通信状態を確認してください。");}
});

profilePublicToggle?.addEventListener(
  "change",
  async () => {
    const user = auth.currentUser;

    if (!user) {
      profilePublicToggle.checked =
        !profilePublicToggle.checked;
      return;
    }

    const newPublicSetting =
      profilePublicToggle.checked;

    profilePublicToggle.disabled = true;

    try {
      const userRef = doc(
        db,
        "users",
        user.uid
      );

      const publicProfileRef = doc(
        db,
        "publicProfiles",
        user.uid
      );

      // 非公開にする場合は、先に公開データを削除
      if (!newPublicSetting) {
        await deleteDoc(publicProfileRef);
      }

      // 本人用プロフィールの公開設定を保存
      await setDoc(
        userRef,
        {
          isProfilePublic: newPublicSetting,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      // 公開する場合は、公開プロフィールを作成
      if (newPublicSetting) {
        const userSnapshot =
          await getDoc(userRef);

        if (userSnapshot.exists()) {
          await syncPublicProfile(
            user,
            userSnapshot.data()
          );
        }
      }

      // メンバー一覧を更新
      await loadMembers();


    } catch (error) {
      console.error(
        "公開設定の変更エラー:",
        error
      );

      alert("公開設定を変更できませんでした。再読み込みして状態を確認してください。");
      try { await loadUserProfile(user); } catch {}

    } finally {
      profilePublicToggle.disabled = false;
    }
  }
);


instagramPublicToggle?.addEventListener("change",async()=>{
  const user=auth.currentUser;
  if(!user){instagramPublicToggle.checked=false;return;}
  instagramPublicToggle.disabled=true;
  try {
    await setDoc(doc(db,"users",user.uid),{
      isInstagramPublic:instagramPublicToggle.checked,updatedAt:serverTimestamp()
    },{merge:true});
    await loadUserProfile(user); // once: also syncs publicProfiles
    await loadMembers();
  }catch(error){
    console.error("Instagram公開設定の保存に失敗:",error);
    alert("公開設定を更新できませんでした。");
    try{await loadUserProfile(user);}catch{}
  }finally{instagramPublicToggle.disabled=false;}
});

const portfolioGrid =
  document.getElementById(
    "portfolio-grid"
  );
const portfolioAddButton =
  document.getElementById(
    "portfolio-add-button"
  );
const portfolioViewAllButton =
  document.getElementById(
    "portfolio-view-all-button"
  );

let isPortfolioExpanded = false;
const portfolioUploadModal =
  document.getElementById(
    "portfolio-upload-modal"
  );

const portfolioUploadBackground =
  document.getElementById(
    "portfolio-upload-background"
  );

const portfolioUploadClose =
  document.getElementById(
    "portfolio-upload-close"
  );

const portfolioUploadForm =
  document.getElementById(
    "portfolio-upload-form"
  );

const portfolioImage =
  document.getElementById(
    "portfolio-image"
  );

const portfolioImagePreview =
  document.getElementById(
    "portfolio-image-preview"
  );

const portfolioTitle =
  document.getElementById(
    "portfolio-title"
  );

const portfolioCategory =
  document.getElementById(
    "portfolio-category"
  );

const portfolioDescription =
  document.getElementById(
    "portfolio-description"
  );

const portfolioUploadMessage =
  document.getElementById(
    "portfolio-upload-message"
  );

const portfolioUploadSubmit =
  document.getElementById(
    "portfolio-upload-submit"
  );
  // Firestoreの作品データから画像カードを作る
function createPortfolioItem(portfolio) {
  const portfolioItem =
    document.createElement("article");

  portfolioItem.className =
    "portfolio-item";

  const portfolioImageElement =
    document.createElement("img");

  portfolioImageElement.className =
    "portfolio-work-image";

  portfolioImageElement.src =
    portfolio.imageUrl || "";

  portfolioImageElement.alt =
    portfolio.title || "作品画像";

  portfolioImageElement.loading =
    "lazy";

  portfolioItem.appendChild(
    portfolioImageElement
  );

  return portfolioItem;
}

// ログイン中のユーザーの作品を読み込む
async function loadUserPortfolios(user) {
  if (
    !user ||
    !portfolioGrid ||
    !portfolioAddButton
  ) {
    return;
  }

  try {
    const portfoliosQuery =
      query(
        collection(db, "portfolios"),
        where("userId", "==", user.uid)
      );

    const portfoliosSnapshot =
      await getDocs(portfoliosQuery);
    const count=document.getElementById("profile-portfolios-count");
    if(count)count.textContent=String(portfoliosSnapshot.size);
    const homeCount=document.getElementById("home-portfolio-count");
    if(homeCount)homeCount.textContent=String(portfoliosSnapshot.size);

    const portfolios =
      portfoliosSnapshot.docs
        .map((portfolioDocument) => ({
          id: portfolioDocument.id,
          ...portfolioDocument.data()
        }))
        .sort((portfolioA, portfolioB) => {
          const timeA =
            portfolioA.createdAt
              ?.toMillis?.() ?? 0;

          const timeB =
            portfolioB.createdAt
              ?.toMillis?.() ?? 0;

          return timeB - timeA;
        });

    // HTMLにある見本作品を削除
    portfolioGrid
      .querySelectorAll(
        ".portfolio-item"
      )
      .forEach((portfolioItem) => {
        portfolioItem.remove();
      });

    const visiblePortfolios =
  isPortfolioExpanded
    ? portfolios
    : portfolios.slice(0, 3);

visiblePortfolios.forEach((portfolio) => {
        const portfolioItem =
          createPortfolioItem(
            portfolio
          );

        portfolioGrid.insertBefore(
          portfolioItem,
          portfolioAddButton
        );
      });
  } catch (error) {
    console.error(
      "作品一覧の読み込みに失敗しました:",
      error
    );
  }
}

portfolioViewAllButton?.addEventListener(
  "click",
  async () => {
    isPortfolioExpanded =
      !isPortfolioExpanded;

    portfolioViewAllButton.textContent =
      isPortfolioExpanded
        ? "最新3件に戻す"
        : "すべて見る ›";

    const user = auth.currentUser;

    if (user) {
      await loadUserPortfolios(user);
    }
  }
);

  function openPortfolioUploadModal() {
  if (!portfolioUploadModal) {
    return;
  }

  portfolioUploadModal.hidden = false;
  document.body.classList.add("modal-open");
}

function closePortfolioUploadModal() {
  if (!portfolioUploadModal) {
    return;
  }

  portfolioUploadModal.hidden = true;
  document.body.classList.remove("modal-open");

  if (portfolioUploadMessage) {
    portfolioUploadMessage.textContent = "";
  }
}

portfolioAddButton?.addEventListener(
  "click",
  openPortfolioUploadModal
);

portfolioUploadClose?.addEventListener(
  "click",
  closePortfolioUploadModal
);

portfolioUploadBackground?.addEventListener(
  "click",
  closePortfolioUploadModal
);


let portfolioPreviewUrl = "";

portfolioImage?.addEventListener(
  "change",
  () => {
    const selectedFile =
      portfolioImage.files?.[0];

    if (portfolioPreviewUrl) {
      URL.revokeObjectURL(
        portfolioPreviewUrl
      );

      portfolioPreviewUrl = "";
    }

    if (
      !selectedFile ||
      !portfolioImagePreview
    ) {
      if (portfolioImagePreview) {
        portfolioImagePreview.hidden = true;
        portfolioImagePreview.removeAttribute(
          "src"
        );
      }

      
      return;
    }

    portfolioPreviewUrl =
      URL.createObjectURL(selectedFile);

    portfolioImagePreview.src =
      portfolioPreviewUrl;

    portfolioImagePreview.hidden = false;
  }
);

portfolioUploadForm?.addEventListener(
  "submit",
  async (event) => {
    event.preventDefault();

    const user = auth.currentUser;
    const selectedFile =
      portfolioImage?.files?.[0];

    const title =
      portfolioTitle?.value.trim() ?? "";

    const category =
      portfolioCategory?.value ?? "";

    const description =
      portfolioDescription?.value.trim() ?? "";

    if (!user) {
      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "ログイン情報が確認できません。";
      }

      return;
    }

    if (!selectedFile) {
      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "作品画像を選択してください。";
      }

      return;
    }

    if (!title || !category) {
      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "作品タイトルと分野を入力してください。";
      }

      return;
    }

    if (!(["image/jpeg", "image/png", "image/webp"].includes(selectedFile.type))) {
      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "画像ファイルを選択してください。";
      }

      return;
    }

    if (portfolioUploadSubmit) {
      portfolioUploadSubmit.disabled = true;
      portfolioUploadSubmit.textContent =
        "画像を準備中...";
    }

    // スマホの大きな写真は、長い辺2048pxに縮めてから送る
    const uploadFile = await resizeImage(selectedFile, {
      maxSize: 2048
    });

    const maxFileSize =
      10 * 1024 * 1024;

    if (uploadFile.size > maxFileSize) {
      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "画像サイズが大きすぎます（10MBまで）。別の画像を選んでください。";
      }

      if (portfolioUploadSubmit) {
        portfolioUploadSubmit.disabled = false;
        portfolioUploadSubmit.textContent =
          "作品を投稿する";
      }

      return;
    }

    if (portfolioUploadSubmit) {
      portfolioUploadSubmit.textContent =
        "投稿中...";
    }

    if (portfolioUploadMessage) {
      portfolioUploadMessage.textContent = "";
    }

    try {
      const safeFileName =
        uploadFile.name.replace(
          /[^a-zA-Z0-9._-]/g,
          "_"
        );

      const storagePath =
        `portfolios/${user.uid}/${Date.now()}-${safeFileName}`;

      const imageStorageRef =
        ref(storage, storagePath);

      await uploadBytes(
        imageStorageRef,
        uploadFile,
        {
          contentType: uploadFile.type
        }
      );

      const imageUrl =
        await getDownloadURL(
          imageStorageRef
        );

      await addDoc(
        collection(db, "portfolios"),
        {
          userId: user.uid,
          title: title,
          category: category,
          description: description,
          imageUrl: imageUrl,
          storagePath: storagePath,
          createdAt: serverTimestamp()
        }
      );

      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "作品を保存しました。";
      }

      portfolioUploadForm.reset();

      if (portfolioPreviewUrl) {
        URL.revokeObjectURL(
          portfolioPreviewUrl
        );

        portfolioPreviewUrl = "";
      }

      if (portfolioImagePreview) {
        portfolioImagePreview.hidden = true;
        portfolioImagePreview.removeAttribute(
          "src"
        );
      }

      await loadUserPortfolios(user);
      closePortfolioUploadModal();

    } catch (error) {
      console.error(
        "作品の投稿に失敗しました:",
        error
      );

      if (portfolioUploadMessage) {
        portfolioUploadMessage.textContent =
          "作品を保存できませんでした。";
      }
    } finally {
      if (portfolioUploadSubmit) {
        portfolioUploadSubmit.disabled = false;
        portfolioUploadSubmit.textContent =
          "作品を投稿する";
      }
    }
  }
);

// ログイン・新規登録フォーム
let isSignUpMode = false;

// エラーメッセージを表示する
function showAuthMessage(message, isSuccess = false) {
  if (!authMessage) {
    return;
  }

  authMessage.textContent = message;

  authMessage.classList.toggle(
    "success-message",
    isSuccess
  );
}

// エラー内容を日本語へ変換する
function getAuthErrorMessage(errorCode) {
  switch (errorCode) {
    case "auth/invalid-email":
      return "メールアドレスの形式が正しくありません。";

    case "auth/weak-password":
      return "パスワードは6文字以上で入力してください。";

    case "auth/email-already-in-use":
      return "このメールアドレスはすでに登録されています。";

    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "メールアドレスまたはパスワードが違います。";

    case "auth/too-many-requests":
      return "試行回数が多すぎます。少し時間を空けてください。";

    case "auth/network-request-failed":
      return "通信に失敗しました。インターネット接続を確認してください。";

    default:
      return "処理に失敗しました。もう一度お試しください。";
  }
}

// ログイン画面を表示する
function showAuthScreen() {
  if (authScreen) {
    authScreen.hidden = false;
    authScreen.style.display = "flex";
  }

  if (archApp) {
    archApp.hidden = true;
    archApp.style.display = "none";
  }
}

// ARCH本体を表示する
function showArchApp() {
  if (authScreen) {
    authScreen.hidden = true;
    authScreen.style.display = "none";
  }

  if (archApp) {
    archApp.hidden = false;
    archApp.style.display = "";
  }
}

// ログインと新規登録を切り替える
function updateAuthMode() {
  if (isSignUpMode) {
    authTitle.textContent = "新規登録";

    authDescription.textContent =
      "プロフィール情報を入力して、ARCHアカウントを作成します。";

    authSubmitButton.textContent =
      "アカウントを作成する";

    authSwitchButton.textContent =
      "すでにアカウントをお持ちの方はこちら";

    authPasswordInput.autocomplete =
      "new-password";

    if (signupProfileFields) {
      signupProfileFields.hidden = false;
      signupProfileFields.style.display = "flex";
    }

    if (signupNameInput) {
      signupNameInput.required = true;
    }

    if (signupSchoolInput) {
      signupSchoolInput.required = true;
    }

    if (signupGradeSelect) {
      signupGradeSelect.required = true;
    }
  } else {
    authTitle.textContent = "ログイン";

    authDescription.textContent =
      "ARCHアカウントへログインしてください。";

    authSubmitButton.textContent =
      "ログイン";

    authSwitchButton.textContent =
      "アカウントをお持ちでない方はこちら";

    authPasswordInput.autocomplete =
      "current-password";

    if (signupProfileFields) {
      signupProfileFields.hidden = true;
      signupProfileFields.style.display = "none";
    }

    if (signupNameInput) {
      signupNameInput.required = false;
    }

    if (signupSchoolInput) {
      signupSchoolInput.required = false;
    }

    if (signupGradeSelect) {
      signupGradeSelect.required = false;
    }
  }

  showAuthMessage("");
}

authSwitchButton?.addEventListener("click", () => {
  isSignUpMode = !isSignUpMode;
  updateAuthMode();
});


authForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email =
    authEmailInput?.value.trim() ?? "";

  const password =
    authPasswordInput?.value ?? "";
    const name =
  signupNameInput?.value.trim() ?? "";

const school =
  signupSchoolInput?.value.trim() ?? "";

const grade =
  signupGradeSelect?.value ?? "";

  if (!email || !password) {
    showAuthMessage(
      "メールアドレスとパスワードを入力してください。"
    );
    return;
  }

  if (password.length < 6) {
    showAuthMessage(
      "パスワードは6文字以上で入力してください。"
    );
    return;
  }
if (
  isSignUpMode &&
  (!name || !school || !grade)
) {
  showAuthMessage(
    "名前・学校名・学年をすべて入力してください。"
  );

  return;
}
  if (authSubmitButton) {
    authSubmitButton.disabled = true;
    authSubmitButton.textContent = "処理中...";
  }

  showAuthMessage("");

  try {
    if (isSignUpMode) {
  // Firebase Authenticationにアカウントを作成
  const userCredential =
    await createUserWithEmailAndPassword(
      auth,
      email,
      password
    );

  const user = userCredential.user;

  // Firestoreにプロフィールを保存
  await setDoc(
    doc(db, "users", user.uid),
    {
      uid: user.uid,
      email: user.email,
      name: name,
      school: school,
      grade: grade,
      bio: "",
      tags: [],
      role: "member",
      isProfilePublic: false,
      isInstagramPublic: false,
      noticeNotifications:false,
      eventNotifications:false,
      memberNotifications:false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }
  );

} else {
  await signInWithEmailAndPassword(
    auth,
    email,
    password
  );
}

    if(isSignUpMode) {
      const user=auth.currentUser;
      if(user) await loadUserProfile(user);
    }
    authForm.reset();
    isSignUpMode=false;
    updateAuthMode();
  } catch (error) {
    console.error(
      "認証処理に失敗しました。",
      error
    );

    showAuthMessage(
      getAuthErrorMessage(error.code)
    );
  } finally {
    if (authSubmitButton) {
      authSubmitButton.disabled = false;
    }

    if(authSubmitButton) authSubmitButton.textContent=isSignUpMode ? "アカウントを作成する" : "ログイン";
  }
});
profileEditImageButton?.addEventListener(
  "click",
  () => {
    profileEditImage?.click();
  }
);
let profileImagePreviewUrl = "";

profileEditImage?.addEventListener(
  "change",
  () => {
    const selectedFile =
      profileEditImage.files?.[0];

    if (profileImagePreviewUrl) {
      URL.revokeObjectURL(
        profileImagePreviewUrl
      );

      profileImagePreviewUrl = "";
    }

    if (
      !selectedFile ||
      !profileEditImagePreview
    ) {
      return;
    }

    profileImagePreviewUrl =
      URL.createObjectURL(selectedFile);

    profileEditImagePreview.src =
      profileImagePreviewUrl;

    profileEditImagePreview.hidden = false;
  }
);

// ログイン状態を監視する
async function openProfileEditModal() {
  if (!profileEditModal) {
    return;
  }

  // 保存済みの卒業予定年度と興味ジャンルを取得
const currentUser = auth.currentUser;

if (currentUser) {
  const userSnapshot = await getDoc(
    doc(db, "users", currentUser.uid)
  );

  const userData = userSnapshot.exists()
    ? userSnapshot.data()
    : {};

  // 卒業予定年度を表示
  if (profileEditGraduationYear) {
    profileEditGraduationYear.value =
      userData.graduationYear || "";
  }

  // 保存済みの興味ジャンルにチェックを入れる
  const savedGenres = Array.isArray(userData.genres)
    ? userData.genres
    : [];

  document.querySelectorAll(
    'input[name="profile-edit-genre"]'
  ).forEach((checkbox) => {
    checkbox.checked =
      savedGenres.includes(checkbox.value);
  });
}

  // 現在の名前を編集欄に表示
  if (profileEditName && profileDisplayName) {
    profileEditName.value =
      profileDisplayName.textContent.trim();
  }

  // 現在の学校名と学年を編集欄に表示
  if (
    profileEditSchool &&
    profileEditGrade &&
    profileSchoolGrade
  ) {
    const schoolGradeText =
      profileSchoolGrade.textContent.trim();

    const schoolGradeParts =
      schoolGradeText.split("・");

    const grade =
      schoolGradeParts.pop() || "";

    const school =
      schoolGradeParts.join("・");

    profileEditSchool.value = school;
    profileEditGrade.value = grade;
  }



  // 現在の自己紹介文を編集欄に表示
  if (profileEditBio && profileBio) {
    const currentBio =
      profileBio.textContent.trim();

    profileEditBio.value =
      currentBio ===
      "自己紹介文はまだ設定されていません。"
        ? ""
        : currentBio;
  }

  // 現在のInstagramユーザー名を編集欄に表示
  if (
    profileEditInstagram &&
    profileInstagramLink
  ) {
    const instagramHref =
      profileInstagramLink.getAttribute("href") || "";

    if (
      instagramHref &&
      instagramHref !== "https://www.instagram.com/"
    ) {
      try {
        const instagramUrl =
          new URL(instagramHref);

        profileEditInstagram.value =
          instagramUrl.pathname
            .replaceAll("/", "")
            .trim();
      } catch {
        profileEditInstagram.value = "";
      }
    } else {
      profileEditInstagram.value = "";
    }
  }

  profileEditModal.hidden = false;
  document.body.classList.add("modal-open");
}

function closeProfileEditModal() {
  if (!profileEditModal) {
    return;
  }

  profileEditModal.hidden = true;
  document.body.classList.remove("modal-open");

  if (profileEditMessage) {
    profileEditMessage.textContent = "";
  }
}

profileEditButtons.forEach((button) => {
  button.addEventListener(
    "click",
    openProfileEditModal
  );
});

// マイページ下部の「プロフィールを編集」メニューからも開く
document
  .getElementById("profile-edit-menu-button")
  ?.addEventListener(
    "click",
    openProfileEditModal
  );

profileEditClose?.addEventListener(
  "click",
  closeProfileEditModal
);

profileEditBackground?.addEventListener(
  "click",
  closeProfileEditModal
);
profileEditForm?.addEventListener(
  "submit",
  async (event) => {
    event.preventDefault();

    const user = auth.currentUser;
const selectedProfileImage =
  profileEditImage?.files?.[0];
    if (!user) {
      if (profileEditMessage) {
        profileEditMessage.textContent =
          "ログイン情報が確認できません。";
      }

      return;
    }

    const name =
      profileEditName?.value.trim() ?? "";

    const school =
      profileEditSchool?.value.trim() ?? "";

    const grade =
      profileEditGrade?.value ?? "";

    const bio =
      profileEditBio?.value.trim() ?? "";
const instagram =
  profileEditInstagram?.value
    .trim()
    .replace(/^@/, "")
    .replaceAll("/", "") ?? "";
    if (!name || !school || !grade) {
      if (profileEditMessage) {
        profileEditMessage.textContent =
          "名前・学校名・学年を入力してください。";
      }

      return;
    }
if (
  selectedProfileImage &&
  !(["image/jpeg","image/png","image/webp"].includes(selectedProfileImage.type))
) {
  if (profileEditMessage) {
    profileEditMessage.textContent =
      "画像ファイルを選択してください。";
  }

  return;
}

// プロフィール画像は小さく表示するので、長い辺800pxに縮めて送る
const profileUploadFile = selectedProfileImage
  ? await resizeImage(selectedProfileImage, {
      maxSize: 800
    })
  : null;

const maxProfileImageSize =
  5 * 1024 * 1024;

if (
  profileUploadFile &&
  profileUploadFile.size >
    maxProfileImageSize
) {
  if (profileEditMessage) {
    profileEditMessage.textContent =
      "プロフィール画像が大きすぎます（5MBまで）。別の画像を選んでください。";
  }

  return;
}
    try {
  let profileImageUrl = null;
  let profileImageStoragePath = null;

  if (profileUploadFile) {
    const safeFileName =
      profileUploadFile.name.replace(
        /[^a-zA-Z0-9._-]/g,
        "_"
      );

    profileImageStoragePath =
      `profile-images/${user.uid}/${Date.now()}-${safeFileName}`;

    const profileImageRef =
      ref(
        storage,
        profileImageStoragePath
      );

    await uploadBytes(
      profileImageRef,
      profileUploadFile,
      {
        contentType:
          profileUploadFile.type
      }
    );

    profileImageUrl =
      await getDownloadURL(
        profileImageRef
      );
  }

  // 選択された興味ジャンルを取得
const selectedGenres = Array.from(
  document.querySelectorAll(
    'input[name="profile-edit-genre"]:checked'
  )
).map((checkbox) => checkbox.value);

 const profileUpdateData = {
  uid: user.uid,
  email: user.email,
  name: name,
  school: school,
  grade: grade,
  graduationYear:
  profileEditGraduationYear?.value?.trim() || "",

   // 興味ジャンルを保存
  genres: selectedGenres,

  bio: bio,
  instagram: instagram,
  updatedAt: serverTimestamp()
};

if (
  profileImageUrl &&
  profileImageStoragePath
) {
  profileUpdateData.profileImageUrl =
    profileImageUrl;

  profileUpdateData.profileImageStoragePath =
    profileImageStoragePath;
}

await setDoc(
  doc(db, "users", user.uid),
  profileUpdateData,
  {
    merge: true
  }
);

      await loadUserProfile(user);
      try { await loadMembers(); } catch (error) {console.warn("メンバー一覧を更新できませんでした:",error);}
      closeProfileEditModal();
    } catch (error) {
      console.error(
        "プロフィール更新エラー:",
        error
      );

      if (profileEditMessage) {
        profileEditMessage.textContent =
          "プロフィールを保存できませんでした。";
      }
    }
  }
);

// ========================================
// 公開プロフィールをFirebaseに同期
// ========================================

async function syncPublicProfile(user, profile) {
  if (!user || !profile) {
    return;
  }

  const publicProfileRef = doc(
    db,
    "publicProfiles",
    user.uid
  );

  // 公開を許可していない場合は公開データを削除
  if (profile.isProfilePublic !== true) {
    await deleteDoc(publicProfileRef);
    return;
  }

  // Instagramも本人が公開を許可した場合だけ掲載
  const instagramPublic =
    profile.isInstagramPublic === true;

  // 個人情報や運営権限を含めずに保存
  await setDoc(publicProfileRef, {
    uid: user.uid,
    name: profile.name || "",
    school: profile.school || "",
    grade: profile.grade || "",
    graduationYear: profile.graduationYear || "",
    bio: profile.bio || "",
    tags: Array.isArray(profile.tags)
      ? profile.tags
      : [],
    genres: Array.isArray(profile.genres)
      ? profile.genres
      : [],
    instagram: instagramPublic
      ? profile.instagram || ""
      : "",
    profileImageUrl: profile.profileImageUrl || "",
    isInstagramPublic: instagramPublic,
    isProfilePublic: true,
    updatedAt: serverTimestamp()
  });
}

async function loadUserProfile(user) {
  if (!user) {
    return;
  }

  const userDocRef = doc(
    db,
    "users",
    user.uid
  );

  const userSnapshot =
    await getDoc(userDocRef);

  if (!userSnapshot.exists()) {
    console.warn(
      "プロフィールデータが見つかりません"
    );

    return;
  }

  let profile = userSnapshot.data();

  // 通知設定の初期値をそろえる（一度だけ）
  try {
    profile = await ensureNotificationDefaults(user, profile);
  } catch (error) {
    console.warn("通知設定の初期値を保存できませんでした:", error);
  }

  // 会員番号がまだなければ、連番で発行する
  if (!Number.isInteger(profile.memberNumber)) {
    try {
      const memberNumber = await ensureMemberNumber(user);
      if (Number.isInteger(memberNumber)) profile = { ...profile, memberNumber };
    } catch (error) {
      console.warn("会員番号を発行できませんでした:", error);
    }
  }

  // 公開プロフィールを同期
try {
  await syncPublicProfile(user, profile);
} catch (error) {
  console.error(
    "公開プロフィールの同期エラー:",
    error
  );
}
if (noticeNotificationToggle) {
  noticeNotificationToggle.checked =
    profile.noticeNotifications === true;
}

if (eventNotificationToggle) {
  eventNotificationToggle.checked =
    profile.eventNotifications === true;
}

if (memberNotificationToggle) {
  memberNotificationToggle.checked =
    profile.memberNotifications === true;
}
  if (profilePublicToggle) {
 profilePublicToggle.checked =
  profile.isProfilePublic === true;
}

if (instagramPublicToggle) {
 instagramPublicToggle.checked =
  profile.isInstagramPublic === true;
}

  if (profileDisplayName) {
    profileDisplayName.textContent =
      profile.name || "名前未設定";
  }

  if (profileSchoolGrade) {
    const school =
      profile.school || "学校未設定";

    const grade =
      profile.grade || "学年未設定";

    profileSchoolGrade.textContent =
      `${school}・${grade}`;
  }

  if (
  profileAvatarImage &&
  profileAvatarInitial
) {
  const profileImageUrl =
    profile.profileImageUrl?.trim() || "";

  if (profileImageUrl) {
    profileAvatarImage.src =
      profileImageUrl;

    profileAvatarImage.hidden = false;
    profileAvatarInitial.hidden = true;
  } else {
    profileAvatarImage.removeAttribute(
      "src"
    );

    profileAvatarImage.hidden = true;
    profileAvatarInitial.hidden = false;

    const name = profile.name || "";

    profileAvatarInitial.textContent =
      name.slice(-1) || "?";
  }
}

// ARCH PASSにプロフィール情報を表示

if (passCardName) {
  passCardName.textContent =
    profile.name || "名前未設定";
}

if (passCardSchoolGrade) {
  passCardSchoolGrade.textContent =
    [
      profile.school,
      profile.grade,
      profile.graduationYear
        ? `${profile.graduationYear}年度卒業予定`
        : ""
    ]
      .filter(Boolean)
      .join("・") || "学校・学年未設定";
}

// ARCH PASSに興味ジャンルを表示
if (passCardGenre) {
  const genres = Array.isArray(profile.genres)
    ? profile.genres
    : [];

  passCardGenre.textContent =
    genres.length > 0
      ? `INTEREST : ${genres.join(" / ")}`
      : "INTEREST : 未設定";
}

// ARCH PASSの会員番号を表示
if (passCardMemberNumber) {
  passCardMemberNumber.textContent =
    formatMemberNumber(profile.memberNumber);
}

if (
  passAvatarImage &&
  passAvatarInitial
) {
  const imageUrl =
    profile.profileImageUrl?.trim() || "";

  if (imageUrl) {
    passAvatarImage.src = imageUrl;
    passAvatarImage.hidden = false;
    passAvatarInitial.hidden = true;
  } else {
    passAvatarImage.removeAttribute("src");
    passAvatarImage.hidden = true;

    passAvatarInitial.textContent =
      (profile.name || "").slice(-1) || "?";

    passAvatarInitial.hidden = false;
  }
}

  if (profileRole) {
  profileRole.textContent = "メンバー"; // 運営表示はAuthクレーム確認後のみ
}

if (profileBio) {
  profileBio.textContent =
    profile.bio?.trim() ||
    "自己紹介文はまだ設定されていません。";
}

const profileTagsContainer=document.getElementById("profile-tags");
if(profileTagsContainer){
  profileTagsContainer.replaceChildren();
  const values=[...(Array.isArray(profile.genres)?profile.genres:[]),
    ...(Array.isArray(profile.tags)?profile.tags:[])];
  [...new Set(values.filter(v=>typeof v==="string"&&v.trim()))].forEach(value=>{
    const tag=document.createElement("span");tag.textContent=value;
    profileTagsContainer.append(tag);
  });
}

if (profileInstagramLink) {
  const instagram =
    (profile.instagram || "")
      .trim()
      .replace(/^@/, "")
      .replaceAll("/", "");

  const shouldShowInstagram = instagram !== "";

  if (shouldShowInstagram) {
    profileInstagramLink.href =
      `https://www.instagram.com/${instagram}/`;

    profileInstagramLink.style.display = "flex";
  } else {
    profileInstagramLink.removeAttribute("href");
    profileInstagramLink.style.display = "none";
  }
}
}

// ========================================
// 運営イベント管理（表示はカスタムクレームで制御）
// ========================================
const adminEventOpen=document.getElementById("admin-event-open");
const adminEventModal=document.getElementById("admin-event-modal");
const adminEventForm=document.getElementById("admin-event-form");
const adminEventList=document.getElementById("admin-event-list");
const adminEventMessage=document.getElementById("admin-event-message");
const adminEventSave=document.getElementById("admin-event-save");
let isVerifiedAdmin=false;
let managedEvents=new Map();
function toAdminDateInput(value) {
  const date=timestampDate(value);
  if(!date)return "";
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(date).replace(" ","T");
}
function jstDateFromLocalInput(value){
  // datetime-local has no timezone: treat every entry as Japan Standard Time.
  return value ? new Date(value+":00+09:00") : null;
}
function resetAdminEventForm(){
  adminEventForm?.reset();
  const id=document.getElementById("admin-event-id");if(id)id.value="";
  if(adminEventMessage){adminEventMessage.textContent="";adminEventMessage.classList.remove("arch-message-info");}
}
// 運営だけに見せるメニュー
const adminMenuButtons=()=>["admin-event-open","admin-attendance-open","admin-notice-open"]
  .map(id=>document.getElementById(id)).filter(Boolean);
function setAdminMenuVisible(visible){
  adminMenuButtons().forEach(button=>{button.hidden=!visible;});
}
async function configureAdminUI(user){
  isVerifiedAdmin=false;
  setAdminMenuVisible(false);
  try{
    const claims=await user.getIdTokenResult();
    if(auth.currentUser?.uid!==user.uid)return;
    isVerifiedAdmin=claims.claims.admin===true;
    setAdminMenuVisible(isVerifiedAdmin);
    const label=document.getElementById("profile-role");
    if(label&&isVerifiedAdmin)label.textContent="運営メンバー";
  }catch(error){console.warn("運営権限を確認できませんでした:",error);}
}
// 運営用の画面は、運営が開いたときだけ読み込む（一般会員の読み込みを軽くする）
document.getElementById("admin-attendance-open")?.addEventListener("click",async()=>{
  if(!isVerifiedAdmin)return;
  const {openAttendanceManager}=await import("./modules/admin-attendance.js");
  await openAttendanceManager();
});
document.getElementById("admin-notice-open")?.addEventListener("click",async()=>{
  if(!isVerifiedAdmin)return;
  const {openNoticeManager}=await import("./modules/admin-tools.js");
  await openNoticeManager();
});
async function loadAdminEvents(){
  if(!isVerifiedAdmin||!adminEventList)return;
  setDataMessage(adminEventList,"イベントを読み込み中...");
  try{
    const snapshot=await getDocs(collection(db,"events"));
    managedEvents=new Map(snapshot.docs.map(d=>[d.id,{id:d.id,...d.data()}]));
    adminEventList.replaceChildren();
    if(!snapshot.size)setDataMessage(adminEventList,"まだイベントが登録されていません。");
    for(const item of managedEvents.values()){
      const row=document.createElement("div");row.className="admin-event-row";
      const label=document.createElement("span");label.textContent=`${item.title||"無題"} / ${formatEventDate(item.startAt)} / ${item.isPublished===true?"公開":"非公開"}`;
      const edit=document.createElement("button");edit.type="button";edit.textContent="編集";
      edit.addEventListener("click",()=>{
        const val=(id,v)=>{const e=document.getElementById(id);if(e)e.value=v??"";};
        val("admin-event-id",item.id);val("admin-event-title",item.title);
        val("admin-event-description",item.description);val("admin-event-start",toAdminDateInput(item.startAt));
        val("admin-event-end",toAdminDateInput(item.endAt));val("admin-event-location",item.location);
        val("admin-event-capacity",item.capacity);val("admin-event-image",item.imageUrl);
        val("admin-event-external-url",item.externalRegistrationUrl);val("admin-event-registration",item.registrationStatus||"draft");
        const check=document.getElementById("admin-event-published");if(check)check.checked=item.isPublished===true;
        if(adminEventMessage)adminEventMessage.textContent="編集中："+(item.title||item.id);
        adminEventForm.scrollIntoView({behavior:"smooth",block:"start"});
      });
      // 申込者の確認・確定・出席の記録
      const applicants=document.createElement("button");applicants.type="button";applicants.textContent="申込者";
      applicants.addEventListener("click",async()=>{
        const {openApplicants}=await import("./modules/admin-tools.js");
        await openApplicants(item.id);
      });
      const actions=document.createElement("span");actions.className="admin-row-actions";
      actions.append(applicants,edit);
      row.append(label,actions);adminEventList.append(row);
    }
  }catch(error){console.error("運営イベント取得エラー:",error);setDataMessage(adminEventList,"一覧を取得できませんでした。Firestoreルールを確認してください。");}
}
adminEventOpen?.addEventListener("click",async()=>{
  if(!isVerifiedAdmin||!adminEventModal)return;
  adminEventModal.hidden=false;
  document.body.classList.add("modal-open");
  await loadAdminEvents();
});
function closeAdminEventModal(){
  if(!adminEventModal)return;
  adminEventModal.hidden=true;
  document.body.classList.remove("modal-open");
}
document.getElementById("admin-event-close")?.addEventListener("click",closeAdminEventModal);
document.getElementById("admin-event-background")?.addEventListener("click",closeAdminEventModal);
document.getElementById("admin-event-reset")?.addEventListener("click",resetAdminEventForm);
adminEventForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const user=auth.currentUser;
  if(!user||!isVerifiedAdmin) return;
  adminEventMessage?.classList.remove("arch-message-info");
  const get=id=>document.getElementById(id)?.value?.trim()||"";
  const id=get("admin-event-id");
  const title=get("admin-event-title"),description=get("admin-event-description"),location=get("admin-event-location");
  const startAt=jstDateFromLocalInput(get("admin-event-start"));
  const endAt=jstDateFromLocalInput(get("admin-event-end"));
  const capacity=Number(get("admin-event-capacity"));
  const imageUrl=get("admin-event-image"),externalRegistrationUrl=get("admin-event-external-url");
  const validUrl = (url) =>
  !url || /^https:\/\//i.test(url);

let validationError = "";

if (!title) {
  validationError = "イベント名を入力してください。";
} else if (!description) {
  validationError = "説明を入力してください。";
} else if (!location) {
  validationError = "開催場所を入力してください。";
} else if (
  !startAt ||
  !Number.isFinite(startAt.getTime())
) {
  validationError = "開催日時を正しく入力してください。";
} else if (
  !endAt ||
  !Number.isFinite(endAt.getTime())
) {
  validationError = "終了日時を正しく入力してください。";
} else if (endAt <= startAt) {
  validationError =
    "終了日時は開催日時より後にしてください。";
} else if (
  !Number.isInteger(capacity) ||
  capacity < 1 ||
  capacity > 10000
) {
  validationError =
    "定員は1〜10000人の整数で入力してください。";
} else if (!validUrl(imageUrl)) {
  validationError =
    "画像URLは https:// から始まるURLにしてください。";
} else if (!validUrl(externalRegistrationUrl)) {
  validationError =
    "外部申込URLは https:// から始まるURLにしてください。";
}

if (validationError) {
  if (adminEventMessage) {
    adminEventMessage.textContent =
      validationError;
  }

  return;
}
  const old=id?managedEvents.get(id):null;
  if(old&&capacity<(Number(old.applicationCount)||0)){
    if(adminEventMessage)adminEventMessage.textContent="現在の申込数より少ない定員には変更できません。";
    return;
  }
  const record={
    title,description,location,capacity,imageUrl,externalRegistrationUrl,
    startAt:Timestamp.fromDate(startAt),endAt:Timestamp.fromDate(endAt),
    registrationStatus:get("admin-event-registration"),
    isPublished:document.getElementById("admin-event-published")?.checked===true,
    updatedAt:serverTimestamp()
  };
  if(adminEventSave)adminEventSave.disabled=true;
  if(adminEventMessage){adminEventMessage.textContent="保存中...";adminEventMessage.classList.add("arch-message-info");}
  try{
    if(id)await updateDoc(doc(db,"events",id),record);
    else await addDoc(collection(db,"events"),{...record,applicationCount:0,createdBy:user.uid,createdAt:serverTimestamp()});
    resetAdminEventForm();
    if(adminEventMessage){adminEventMessage.textContent="保存しました。";adminEventMessage.classList.add("arch-message-info");}
    await Promise.allSettled([loadAdminEvents(),loadEvents()]);
  }catch(error){console.error("イベント保存失敗:",error);adminEventMessage?.classList.remove("arch-message-info");if(adminEventMessage)adminEventMessage.textContent="保存できませんでした。権限とFirestoreルールを確認してください。";}
  finally{if(adminEventSave)adminEventSave.disabled=false;}
});

// 運営画面などでデータが変わったら、会員側の表示も読み直す
document.addEventListener("arch:notices-changed",()=>{loadNotices();});
document.addEventListener("arch:events-changed",()=>{
  loadEvents();
  if(auth.currentUser)loadMyEventApplications(auth.currentUser);
});
document.addEventListener("arch:attendance-changed",()=>{loadAttendanceForms();});

// 通知ベルから開く
function showPage(pageId){
  const target=document.getElementById(pageId);
  if(!target)return;
  pages.forEach(page=>page.classList.toggle("active-page",page===target));
  navigationItems.forEach(item=>item.classList.toggle("active",item.dataset.page===pageId));
  window.scrollTo({top:0,behavior:"smooth"});
}
document.addEventListener("arch:open-item",async event=>{
  const {kind,id}=event.detail||{};
  if(kind==="notice"){
    showPage("notices-page");
    if(!noticeCache.has(id))await loadNotices();
    if(noticeCache.has(id))openNoticeModal({dataset:{noticeId:id}});
  }else if(kind==="event"){
    showPage("events-page");
    openEventModal(id);
  }else if(kind==="member"){
    showPage("members-page");
  }
});

onAuthStateChanged(auth, async user=>{
  if(!user){
    eventCache.clear();noticeCache.clear();
    const connectionCount=document.getElementById("profile-connections-count");
    if(connectionCount)connectionCount.textContent="0";
    isVerifiedAdmin=false;
    setAdminMenuVisible(false);
    resetAttendance();
    resetNotifications();
    showAuthScreen();
    return;
  }
  showArchApp();
  await Promise.allSettled([
    loadUserProfile(user),loadMembers(),loadUserPortfolios(user),
    loadMyArchActivities(user),loadMyEventApplications(user),loadEvents(),loadNotices(),
    loadConnectionCount(user),loadAttendanceForms(user),loadStaffCount()
  ]);
  if(auth.currentUser?.uid!==user.uid)return;
  await configureAdminUI(user);
  // 出欠フォームの読み込み後に、通知の数を数える
  await refreshNotifications(user);
});