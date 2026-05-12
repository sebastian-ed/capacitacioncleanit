(() => {
  const config = window.CLEANIT_SUPABASE_CONFIG || {};
  const seed = window.MANUAL_SEED || [];
  const STORAGE_KEY = config.storageKey || "cleanit_wiki_auth_v6";
  const hasSupabase = Boolean(
    window.supabase &&
    config.url &&
    config.anonKey &&
    /^https:\/\/.+\.supabase\.co/i.test(config.url)
  );
  const supabaseClient = hasSupabase
    ? window.supabase.createClient(config.url, config.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: "pkce",
          storageKey: STORAGE_KEY,
          // En algunos navegadores/GitHub Pages el LockManager de Supabase puede quedar esperando
          // y bloquear getSession(). Esta app se usa como panel simple, no multi-tab crítico;
          // por eso usamos un lock directo y dejamos la seguridad en Supabase RLS.
          lock: async (_name, _acquireTimeout, fn) => await fn()
        }
      })
    : null;

  const state = {
    sections: [],
    filteredSections: [],
    progress: new Set(JSON.parse(localStorage.getItem("cleanit.progress.v1") || "[]")),
    session: null,
    profile: null,
    activeAdminSectionId: null,
    activeAdminStepId: null,
    adminSectionDraft: false,
    adminStepDraft: false,
    loading: false
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {
    sidebar: $("#sidebar"),
    menuToggle: $("#menuToggle"),
    sectionNav: $("#sectionNav"),
    sectionsContainer: $("#sectionsContainer"),
    searchInput: $("#searchInput"),
    progressNumber: $("#progressNumber"),
    progressBar: $("#progressBar"),
    resetProgressBtn: $("#resetProgressBtn"),
    startBtn: $("#startBtn"),
    openChecklistBtn: $("#openChecklistBtn"),
    trainingModeBtn: $("#trainingModeBtn"),
    adminOpenBtn: $("#adminOpenBtn"),
    adminModal: $("#adminModal"),
    closeAdminModal: $("#closeAdminModal"),
    supabaseWarning: $("#supabaseWarning"),
    authPanel: $("#authPanel"),
    adminDashboard: $("#adminDashboard"),
    loginForm: $("#loginForm"),
    signupForm: $("#signupForm"),
    recoverForm: $("#recoverForm"),
    passwordUpdateForm: $("#passwordUpdateForm"),
    adminStatusCard: $("#adminStatusCard"),
    sectionAdminList: $("#sectionAdminList"),
    stepAdminList: $("#stepAdminList"),
    sectionForm: $("#sectionForm"),
    stepForm: $("#stepForm"),
    newSectionBtn: $("#newSectionBtn"),
    newStepBtn: $("#newStepBtn"),
    deleteSectionBtn: $("#deleteSectionBtn"),
    deleteStepBtn: $("#deleteStepBtn"),
    userList: $("#userList"),
    seedButton: $("#seedButton"),
    logoutBtn: $("#logoutBtn"),
    toast: $("#toast"),
    modulePicker: $("#modulePicker"),
    moduleOutput: $("#moduleOutput")
  };

  function normalizeText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function slugify(value) {
    return normalizeText(value)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `seccion-${Date.now()}`;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function linesToArray(value) {
    return String(value || "")
      .split("\n")
      .map(item => item.trim())
      .filter(Boolean);
  }

  function arrayToLines(value) {
    return Array.isArray(value) ? value.join("\n") : "";
  }

  function getStepKey(step) {
    return step.id || `${step.section_slug || "section"}:${slugify(step.title)}`;
  }

  function flattenSteps(sections = state.sections) {
    return sections.flatMap(section => (section.steps || []).map(step => ({ ...step, section })));
  }

  function saveProgress() {
    localStorage.setItem("cleanit.progress.v1", JSON.stringify(Array.from(state.progress)));
  }

  function showToast(message, type = "default") {
    els.toast.textContent = message;
    els.toast.dataset.type = type;
    els.toast.classList.add("show");
    clearTimeout(showToast._timeout);
    showToast._timeout = setTimeout(() => els.toast.classList.remove("show"), 3600);
  }

  function getRedirectUrl() {
    return config.resetRedirectUrl || `${window.location.origin}${window.location.pathname}`;
  }

  function withTimeout(promise, ms = 6500, label = "Operación") {
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(`${label} tardó demasiado. Se reinició el estado local de sesión.`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
  }

  function clearLocalAuthState() {
    const knownKeys = new Set([
      STORAGE_KEY,
      "cleanit_wiki_auth_v1",
      "cleanit_wiki_auth_v2",
      "cleanit_wiki_auth_v3",
      "cleanit_wiki_auth_v4",
      "cleanit_wiki_auth_v5",
      "cleanit_wiki_auth_v6"
    ]);

    try {
      Object.keys(localStorage).forEach(key => {
        if (knownKeys.has(key) || key.startsWith("cleanit_wiki_auth")) {
          localStorage.removeItem(key);
        }
      });
    } catch (error) {
      console.warn("No se pudo limpiar la sesión local.", error);
    }
  }

  function getStoredAuthSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.access_token || !parsed?.user) return null;
      return parsed;
    } catch (error) {
      console.warn("No se pudo leer la sesión local almacenada.", error);
      return null;
    }
  }

  function profileRole(profile = state.profile) {
    return String(profile?.role || "").trim().toLowerCase();
  }

  function profileStatus(profile = state.profile) {
    return String(profile?.status || "").trim().toLowerCase();
  }

  function profileApprovedFlag(profile = state.profile) {
    return profile?.approved === true || String(profile?.approved).trim().toLowerCase() === "true";
  }

  function hasAdminRole(profile = state.profile) {
    return ["admin", "super_admin"].includes(profileRole(profile));
  }

  function hasApprovedStatus(profile = state.profile) {
    if (profileRole(profile) === "super_admin") return true;
    return profileStatus(profile) === "approved" || profileApprovedFlag(profile);
  }

  function canWriteByProfile(profile = state.profile) {
    const role = profileRole(profile);
    if (role === "super_admin") return true;
    if (role === "admin") return hasApprovedStatus(profile);
    return false;
  }

  async function ensureApprovedAdmin() {
    if (!supabaseClient) return false;

    // Regla central v6: si el perfil ya fue leído como super_admin/admin aprobado,
    // no volvemos a llamar getSession() antes de guardar. Ese llamado era el bloqueo.
    if (canWriteByProfile(state.profile)) return true;

    const storedSession = getStoredAuthSession();
    if (!state.session?.user && storedSession?.user) {
      state.session = storedSession;
    }

    if (!state.profile && state.session?.user) await loadProfile();
    if (canWriteByProfile(state.profile)) return true;

    // Último intento no bloqueante. Si falla, no vaciamos el estado.
    if (!state.session?.user) {
      state.session = await safeGetSession({ silent: true, preserveOnFail: true });
    }
    if (state.session?.user && !state.profile) await loadProfile();
    if (canWriteByProfile(state.profile)) return true;

    // No intentamos adivinar más desde el navegador. Si visualmente sos super_admin y falla acá,
    // el problema está en sesión/auth, no en el rol.
    showToast("No se pudo confirmar la sesión activa. Cerrá sesión, ingresá de nuevo y reintentá.", "warning");
    return false;
  }

  function getDbErrorMessage(error, fallback = "No se pudo completar la operación.") {
    const raw = String(error?.message || "");
    if (error?.code === "42501" || /row-level security|permission denied|not allowed|violates row-level/i.test(raw)) {
      return "Supabase bloqueó la operación por permisos/RLS. Ejecutá supabase/update_v6_permisos.sql y volvé a iniciar sesión.";
    }
    if (error?.code === "23505") {
      return "Ya existe un registro con ese slug. Cambiá el slug o el título.";
    }
    return raw || fallback;
  }

  async function safeGetSession(options = {}) {
    const { silent = false, preserveOnFail = true } = options;
    if (!supabaseClient) return null;
    if (state.session?.user) return state.session;

    const storedSession = getStoredAuthSession();
    if (storedSession?.user) {
      state.session = storedSession;
    }

    try {
      const { data, error } = await withTimeout(supabaseClient.auth.getSession(), 12000, "La sesión");
      if (error) throw error;
      state.session = data.session || state.session || null;
      return state.session;
    } catch (error) {
      console.warn("No se pudo confirmar getSession(). Se conserva el estado y Supabase validará RLS.", error);
      if (!preserveOnFail) {
        state.session = null;
        state.profile = null;
        clearLocalAuthState();
      }
      if (!silent && !state.session?.user) showToast("No se pudo confirmar la sesión. Ingresá nuevamente.", "warning");
      return state.session || null;
    }
  }

  function cloneSeed() {
    return seed.map(section => ({
      ...section,
      id: section.id || section.slug,
      steps: (section.steps || []).map((step, index) => ({
        ...step,
        id: step.id || `${section.slug}-${index + 1}`,
        section_id: section.id || section.slug,
        section_slug: section.slug,
        is_published: step.is_published !== false,
        is_critical: Boolean(step.is_critical),
        sort_order: step.sort_order ?? (index + 1) * 10
      })),
      is_published: section.is_published !== false
    }));
  }

  async function loadManual() {
    if (!supabaseClient) {
      state.sections = cloneSeed();
      state.filteredSections = state.sections;
      renderApp();
      return;
    }

    try {
      const { data: sections, error: sectionsError } = await supabaseClient
        .from("manual_sections")
        .select("*")
        .order("sort_order", { ascending: true });
      if (sectionsError) throw sectionsError;

      const { data: steps, error: stepsError } = await supabaseClient
        .from("manual_steps")
        .select("*")
        .order("sort_order", { ascending: true });
      if (stepsError) throw stepsError;

      if (!sections || sections.length === 0) {
        state.sections = cloneSeed();
      } else {
        state.sections = sections.map(section => ({
          ...section,
          steps: (steps || [])
            .filter(step => step.section_id === section.id)
            .map(step => ({
              ...step,
              bullets: Array.isArray(step.bullets) ? step.bullets : [],
              warnings: Array.isArray(step.warnings) ? step.warnings : [],
              checklist: Array.isArray(step.checklist) ? step.checklist : [],
              section_slug: section.slug
            }))
        }));
      }
      applySearch();
      renderAdminContent();
    } catch (error) {
      console.warn("No se pudo leer Supabase. Se usa contenido local.", error);
      state.sections = cloneSeed();
      state.filteredSections = state.sections;
      renderApp();
      showToast("No se pudo leer Supabase. Se muestra el manual local.", "warning");
    }
  }

  function applySearch() {
    const query = normalizeText(els.searchInput.value);
    if (!query) {
      state.filteredSections = state.sections;
      renderApp();
      return;
    }

    state.filteredSections = state.sections
      .map(section => {
        const sectionText = normalizeText(`${section.title} ${section.summary}`);
        const steps = (section.steps || []).filter(step => {
          const stepText = normalizeText(`${step.title} ${step.body} ${(step.bullets || []).join(" ")} ${(step.warnings || []).join(" ")} ${(step.checklist || []).join(" ")}`);
          return sectionText.includes(query) || stepText.includes(query);
        });
        return sectionText.includes(query) ? section : { ...section, steps };
      })
      .filter(section => (section.steps || []).length > 0 || normalizeText(`${section.title} ${section.summary}`).includes(query));

    renderApp();
  }

  function renderApp() {
    renderSidebar();
    renderSections();
    updateProgressUI();
    renderDecisionTool();
  }

  function renderSidebar() {
    els.sectionNav.innerHTML = "";
    state.sections.forEach((section, index) => {
      const steps = section.steps || [];
      const done = steps.filter(step => state.progress.has(getStepKey(step))).length;
      const percent = steps.length ? Math.round((done / steps.length) * 100) : 0;
      const button = document.createElement("button");
      button.className = "nav-item";
      button.type = "button";
      button.innerHTML = `
        <span class="nav-badge">${escapeHtml(section.icon || String(index + 1).padStart(2, "0"))}</span>
        <span>
          <span class="nav-title">${escapeHtml(section.title)}</span>
          <span class="nav-meta">${steps.length} pasos</span>
        </span>
        <span class="nav-progress">${percent}%</span>
      `;
      button.addEventListener("click", () => {
        document.getElementById(section.slug)?.scrollIntoView({ behavior: "smooth", block: "start" });
        els.sidebar.classList.remove("open");
      });
      els.sectionNav.appendChild(button);
    });
  }

  function renderSections() {
    els.sectionsContainer.innerHTML = "";
    if (state.filteredSections.length === 0) {
      els.sectionsContainer.innerHTML = `<div class="manual-section no-results">No hay resultados para esa búsqueda. Probá con otro término operativo.</div>`;
      return;
    }

    const sectionTemplate = $("#sectionTemplate");
    const stepTemplate = $("#stepTemplate");

    state.filteredSections.forEach((section, sectionIndex) => {
      const sectionNode = sectionTemplate.content.firstElementChild.cloneNode(true);
      sectionNode.id = section.slug;
      $(".section-icon", sectionNode).textContent = section.icon || String(sectionIndex + 1).padStart(2, "0");
      $(".section-count", sectionNode).textContent = `Módulo ${String(sectionIndex + 1).padStart(2, "0")}`;
      $("h2", sectionNode).textContent = section.title;
      $(".manual-section-header p:last-child", sectionNode).textContent = section.summary || "";
      const stepsList = $(".steps-list", sectionNode);

      (section.steps || []).forEach((step, stepIndex) => {
        const stepNode = stepTemplate.content.firstElementChild.cloneNode(true);
        if (step.is_critical) stepNode.classList.add("critical");
        const key = getStepKey(step);
        $(".step-number", stepNode).textContent = String(stepIndex + 1).padStart(2, "0");
        $("h3", stepNode).textContent = step.title;
        $(".step-body", stepNode).textContent = step.body || "";
        const detail = $(".step-detail", stepNode);
        detail.innerHTML = renderDetailBox("Acción operativa", step.bullets, "") +
          renderDetailBox("Alertas críticas", step.warnings, "warning") +
          renderDetailBox("Checklist del paso", step.checklist, "check");
        const completeButton = $(".complete-button", stepNode);
        const isDone = state.progress.has(key);
        completeButton.textContent = isDone ? "Leído / incorporado" : "Marcar como leído";
        completeButton.classList.toggle("done", isDone);
        completeButton.addEventListener("click", () => {
          if (state.progress.has(key)) state.progress.delete(key);
          else state.progress.add(key);
          saveProgress();
          renderApp();
        });
        stepsList.appendChild(stepNode);
      });

      els.sectionsContainer.appendChild(sectionNode);
    });
  }

  function renderDetailBox(title, items, type) {
    if (!Array.isArray(items) || items.length === 0) return "";
    return `
      <div class="detail-box ${type || ""}">
        <strong>${escapeHtml(title)}</strong>
        <ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      </div>
    `;
  }

  function updateProgressUI() {
    const total = flattenSteps().length;
    const completed = flattenSteps().filter(step => state.progress.has(getStepKey(step))).length;
    const percent = total ? Math.round((completed / total) * 100) : 0;
    els.progressNumber.textContent = `${percent}%`;
    els.progressBar.style.width = `${percent}%`;
  }

  function renderDecisionTool() {
    const checked = $$('input[type="checkbox"]:checked', els.modulePicker).map(input => input.value);
    const base = [
      "Base común: observar sector, elegir kit, usar EPP, trabajar de arriba hacia abajo, limpiar puntos de contacto, hacer piso al final y controlar antes de retirarse."
    ];
    const map = {
      altos: "Paredes/techos/palier: globo o telescópico, plumero, paño seco, paño apenas húmedo y microfibra. Sin químico habitual; no mojar paredes sin validar material.",
      hall: "Hall/acceso: paños, microfibra, limpiavidrios o detergente diluido si hay vidrio, escoba, pala, balde, trapo/secador, bolsa y perfume de piso si corresponde.",
      ascensor: "Ascensor: Wood/Steel Shine para metal, detergente neutro o multiuso suave, microfibra, pulverizador, ballerina y desinfectante aplicado sobre paño para botonera.",
      escaleras: "Escaleras: escoba, pala, bolsa, paño para barandas, detergente diluido para piso, trapo o mopa bien escurrida y cartel de piso mojado.",
      pisos: "Pisos: detergente + perfume/aromatizante, trapo de piso, secador, escoba, pala, balde, cabo y agua limpia. Primero barrer; después lavar o trapear.",
      vidrios: "Vidrios/espejos: detergente diluido, corderito, secador de vidrios, microfibra y pulverizador. Terminar bordes con microfibra seca.",
      escritorios: "Escritorios/mesas: Wood + microfibra para madera; producto neutro o detergente diluido para melamina, fórmica, plástico o metal. No tocar ni ordenar documentación.",
      banos: "Baños: guantes, lavandina líquida, lavandina en gel, Cream, Sarro Attack solo si hay sarro, esponja, fibra verde con cuidado, rejilla, pulverizador, cepillo sanitario y balde.",
      cocina: "Cocina: detergente, esponja, rejilla, pulverizador, guantes y fibra verde solo donde no raye. Retirar residuos, limpiar, repasar/enjuagar y secar.",
      residuos: "Residuos/tachos: guantes, bolsas 45x60, 70x50 o 90x110 según cesto, paño/rejilla, producto compatible. Lo dudoso no se tira sin consultar."
    };
    const output = checked.length ? base.concat(checked.map(key => map[key])) : [];
    els.moduleOutput.innerHTML = output.length
      ? `<strong>Kit operativo recomendado:</strong><ul>${output.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
      : "Seleccioná la tarea o sector para ver el kit recomendado.";
  }

  function openAdminModal() {
    els.adminModal.classList.add("open");
    els.adminModal.setAttribute("aria-hidden", "false");
    els.supabaseWarning.hidden = hasSupabase;
    refreshAuthUI();
  }

  function closeAdminModal() {
    els.adminModal.classList.remove("open");
    els.adminModal.setAttribute("aria-hidden", "true");
  }

  async function refreshAuthUI() {
    if (!supabaseClient) {
      els.authPanel.hidden = false;
      els.adminDashboard.hidden = true;
      $$("button, input", els.authPanel).forEach(item => item.disabled = true);
      return;
    }
    state.session = await safeGetSession({ silent: true, preserveOnFail: true });
    if (state.session?.user) await loadProfile();

    if (state.session?.user || state.profile) {
      els.authPanel.hidden = true;
      els.adminDashboard.hidden = false;
      renderAdminStatus();
      renderAdminContent();
      renderUsers();
    } else {
      state.profile = null;
      els.authPanel.hidden = false;
      els.adminDashboard.hidden = true;
    }
  }

  async function loadProfile() {
    if (!supabaseClient) return null;
    if (!state.session?.user) {
      const storedSession = getStoredAuthSession();
      if (storedSession?.user) state.session = storedSession;
    }
    if (!state.session?.user) return null;

    const { data, error } = await supabaseClient
      .from("profiles")
      .select("*")
      .eq("id", state.session.user.id)
      .maybeSingle();
    if (error) {
      showToast("Sesión iniciada, pero no se pudo leer el perfil. Revisá el SQL/RLS.", "warning");
      console.warn(error);
      return null;
    }
    state.profile = data;
    return data;
  }

  function isApprovedAdmin() {
    return Boolean(hasAdminRole(state.profile) && hasApprovedStatus(state.profile));
  }

  function isSuperAdmin() {
    return Boolean(profileRole(state.profile) === "super_admin");
  }

  function renderAdminStatus() {
    const profile = state.profile;
    if (!profile) {
      els.adminStatusCard.innerHTML = `<strong>Perfil no disponible.</strong><p class="microcopy">Ejecutá el SQL de Supabase y volvé a iniciar sesión.</p>`;
      return;
    }
    const statusClass = profile.status || "pending";
    els.adminStatusCard.innerHTML = `
      <strong>${escapeHtml(profile.full_name || profile.email || "Usuario")}</strong>
      <p class="microcopy">Rol: <span class="badge">${escapeHtml(profile.role)}</span> Estado: <span class="badge ${statusClass}">${escapeHtml(profile.status)}</span> Aprobación: <span class="badge ${hasApprovedStatus(profile) ? "approved" : "pending"}">${hasApprovedStatus(profile) ? "habilitada" : "pendiente"}</span></p>
      ${isApprovedAdmin() ? "" : `<p class="microcopy">Tu usuario todavía no está aprobado. Un super admin debe habilitarte antes de editar contenido.</p>`}
    `;
    $$("input, textarea, button", $("#adminContentView")).forEach(element => {
      element.disabled = !canWriteByProfile(state.profile);
    });
    updateAdminEditorStateUI();
    $("[data-admin-view='users']").disabled = !isSuperAdmin();
  }

  function setActiveAuthTab(tab) {
    $$('[data-auth-tab]').forEach(button => button.classList.toggle("active", button.dataset.authTab === tab));
    $$(".auth-form", els.authPanel).forEach(form => form.classList.remove("active"));
    const formMap = { login: els.loginForm, signup: els.signupForm, recover: els.recoverForm };
    formMap[tab]?.classList.add("active");
  }

  function setAdminView(view) {
    $$('[data-admin-view]').forEach(button => button.classList.toggle("active", button.dataset.adminView === view));
    $$(".admin-view").forEach(panel => panel.classList.remove("active"));
    $(`#admin${view.charAt(0).toUpperCase() + view.slice(1)}View`)?.classList.add("active");
    if (view === "users") renderUsers();
  }

  async function handleLogin(event) {
    event.preventDefault();
    if (!supabaseClient) return;
    const formData = new FormData(event.currentTarget);
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: formData.get("email"),
      password: formData.get("password")
    });
    if (error) return showToast(error.message, "danger");
    state.session = data?.session || null;
    if (state.session?.user) await loadProfile();
    showToast("Ingreso correcto.");
    await refreshAuthUI();
  }

  async function handleSignup(event) {
    event.preventDefault();
    if (!supabaseClient) return;
    const formData = new FormData(event.currentTarget);
    const { error } = await supabaseClient.auth.signUp({
      email: formData.get("email"),
      password: formData.get("password"),
      options: { data: { full_name: formData.get("full_name") } }
    });
    if (error) return showToast(error.message, "danger");
    showToast("Usuario creado. Si es el primero, queda como super admin; si no, queda pendiente de aprobación.");
    event.currentTarget.reset();
    setActiveAuthTab("login");
  }

  async function handleRecover(event) {
    event.preventDefault();
    if (!supabaseClient) return;
    const formData = new FormData(event.currentTarget);
    const { error } = await supabaseClient.auth.resetPasswordForEmail(formData.get("email"), {
      redirectTo: getRedirectUrl()
    });
    if (error) return showToast(error.message, "danger");
    showToast("Enlace de recuperación enviado.");
    event.currentTarget.reset();
  }

  async function handlePasswordUpdate(event) {
    event.preventDefault();
    if (!supabaseClient) return;
    const formData = new FormData(event.currentTarget);
    const { error } = await supabaseClient.auth.updateUser({ password: formData.get("password") });
    if (error) return showToast(error.message, "danger");
    showToast("Contraseña actualizada.");
    els.passwordUpdateForm.hidden = true;
    els.passwordUpdateForm.classList.remove("active");
    setActiveAuthTab("login");
  }

  async function handleRecoveryCode() {
    if (!supabaseClient) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (!code) return;
    const { error } = await supabaseClient.auth.exchangeCodeForSession(code);
    if (!error) {
      openAdminModal();
      els.authPanel.hidden = false;
      els.adminDashboard.hidden = true;
      $$(".auth-form", els.authPanel).forEach(form => form.classList.remove("active"));
      els.passwordUpdateForm.hidden = false;
      els.passwordUpdateForm.classList.add("active");
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  function setSectionEditorTitle(text) {
    const title = $("#sectionFormTitle");
    if (title) title.textContent = text;
  }

  function setFormDisabled(form, disabled) {
    if (!form) return;
    $$('input, textarea, button', form).forEach(element => {
      element.disabled = disabled;
    });
  }

  function updateAdminEditorStateUI() {
    const canWrite = canWriteByProfile(state.profile);
    const editingNewSection = state.adminSectionDraft === true;
    const editingNewStep = state.adminStepDraft === true;

    setSectionEditorTitle(editingNewSection ? "Nueva sección" : "Editar sección");
    if (els.deleteSectionBtn) els.deleteSectionBtn.hidden = editingNewSection || !state.activeAdminSectionId;
    if (els.deleteStepBtn) els.deleteStepBtn.hidden = editingNewStep || !state.activeAdminStepId;
    if (els.newStepBtn) els.newStepBtn.disabled = !canWrite || editingNewSection || !state.activeAdminSectionId;

    // No se pueden crear pasos hasta que la nueva sección exista en Supabase.
    setFormDisabled(els.sectionForm, !canWrite);
    setFormDisabled(els.stepForm, !canWrite || editingNewSection || !state.activeAdminSectionId);

    // Los botones de eliminar siguen la regla anterior aunque el form esté habilitado.
    if (els.deleteSectionBtn) els.deleteSectionBtn.disabled = !canWrite || editingNewSection || !state.activeAdminSectionId;
    if (els.deleteStepBtn) els.deleteStepBtn.disabled = !canWrite || editingNewStep || !state.activeAdminStepId;
  }

  function startNewSection() {
    state.adminSectionDraft = true;
    state.adminStepDraft = false;
    state.activeAdminSectionId = null;
    state.activeAdminStepId = null;
    clearSectionForm();
    clearStepForm();
    renderAdminContent({ preserveDraft: true });
    els.sectionForm.elements.title.focus();
  }

  function startNewStep() {
    const selected = state.sections.find(section => section.id === state.activeAdminSectionId);
    if (!selected) {
      showToast("Primero guardá o seleccioná una sección.", "warning");
      return;
    }
    state.adminStepDraft = true;
    state.activeAdminStepId = null;
    clearStepForm();
    renderStepAdminList({ preserveDraft: true });
    els.stepForm.elements.title.focus();
  }

  function renderAdminContent(options = {}) {
    if (!els.sectionAdminList) return;
    const preserveDraft = options.preserveDraft === true;
    els.sectionAdminList.innerHTML = "";
    state.sections.forEach(section => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `list-item ${!state.adminSectionDraft && state.activeAdminSectionId === section.id ? "active" : ""}`;
      button.innerHTML = `<strong>${escapeHtml(section.title)}</strong><small>${escapeHtml(section.slug)} · ${(section.steps || []).length} pasos</small>`;
      button.addEventListener("click", () => selectAdminSection(section.id));
      els.sectionAdminList.appendChild(button);
    });

    if (state.adminSectionDraft) {
      // Clave del FIX v6: no autoseleccionar la primera sección cuando el usuario está cargando una nueva.
      // Antes cualquier refresh de sesión/render volvía a Objetivo y estándar Clean It.
      if (!preserveDraft && !els.sectionForm.elements.id.value) {
        els.sectionForm.elements.id.value = "";
      }
      els.stepAdminList.innerHTML = `<p class="microcopy">Guardá primero la nueva sección. Después vas a poder cargar sus pasos.</p>`;
      updateAdminEditorStateUI();
      return;
    }

    if (!state.activeAdminSectionId && state.sections[0]) state.activeAdminSectionId = state.sections[0].id;
    const selected = state.sections.find(section => section.id === state.activeAdminSectionId) || state.sections[0];
    if (selected) fillSectionForm(selected);
    renderStepAdminList();
    updateAdminEditorStateUI();
  }

  function selectAdminSection(sectionId) {
    state.adminSectionDraft = false;
    state.adminStepDraft = false;
    state.activeAdminSectionId = sectionId;
    state.activeAdminStepId = null;
    const selected = state.sections.find(section => section.id === sectionId);
    if (selected) fillSectionForm(selected);
    renderAdminContent();
  }

  function fillSectionForm(section) {
    state.adminSectionDraft = false;
    els.sectionForm.elements.id.value = section.id || "";
    els.sectionForm.elements.title.value = section.title || "";
    els.sectionForm.elements.slug.value = section.slug || slugify(section.title);
    els.sectionForm.elements.icon.value = section.icon || "";
    els.sectionForm.elements.sort_order.value = section.sort_order || 0;
    els.sectionForm.elements.summary.value = section.summary || "";
    els.sectionForm.elements.is_published.checked = section.is_published !== false;
    els.stepForm.elements.section_id.value = section.id || "";
    setSectionEditorTitle("Editar sección");
  }

  function renderStepAdminList(options = {}) {
    const preserveDraft = options.preserveDraft === true;
    els.stepAdminList.innerHTML = "";
    const selected = state.sections.find(section => section.id === state.activeAdminSectionId);
    if (!selected) {
      updateAdminEditorStateUI();
      return;
    }
    (selected.steps || []).forEach(step => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `list-item ${!state.adminStepDraft && state.activeAdminStepId === step.id ? "active" : ""}`;
      button.innerHTML = `<strong>${escapeHtml(step.title)}</strong><small>Orden ${step.sort_order || 0}${step.is_critical ? " · crítico" : ""}</small>`;
      button.addEventListener("click", () => {
        state.adminStepDraft = false;
        state.activeAdminStepId = step.id;
        fillStepForm(step);
        renderStepAdminList();
      });
      els.stepAdminList.appendChild(button);
    });
    if (state.adminStepDraft) {
      if (preserveDraft) {
        updateAdminEditorStateUI();
        return;
      }
      state.activeAdminStepId = null;
      updateAdminEditorStateUI();
      return;
    }
    if (!state.activeAdminStepId && selected.steps?.[0]) {
      state.activeAdminStepId = selected.steps[0].id;
      fillStepForm(selected.steps[0]);
    }
    updateAdminEditorStateUI();
  }

  function fillStepForm(step) {
    els.stepForm.elements.id.value = step.id || "";
    els.stepForm.elements.section_id.value = step.section_id || state.activeAdminSectionId || "";
    els.stepForm.elements.title.value = step.title || "";
    els.stepForm.elements.body.value = step.body || "";
    els.stepForm.elements.bullets.value = arrayToLines(step.bullets);
    els.stepForm.elements.warnings.value = arrayToLines(step.warnings);
    els.stepForm.elements.checklist.value = arrayToLines(step.checklist);
    els.stepForm.elements.sort_order.value = step.sort_order || 0;
    els.stepForm.elements.is_critical.checked = Boolean(step.is_critical);
    els.stepForm.elements.is_published.checked = step.is_published !== false;
  }

  function clearSectionForm() {
    els.sectionForm.reset();
    els.sectionForm.elements.id.value = "";
    els.sectionForm.elements.slug.value = "";
    els.sectionForm.elements.slug.dataset.manual = "false";
    els.sectionForm.elements.slug.dataset.lastAutoSlug = "";
    els.sectionForm.elements.icon.value = "";
    els.sectionForm.elements.sort_order.value = (state.sections.length + 1) * 10;
    els.sectionForm.elements.is_published.checked = true;
    setSectionEditorTitle("Nueva sección");
  }

  function clearStepForm() {
    const selected = state.sections.find(section => section.id === state.activeAdminSectionId);
    els.stepForm.reset();
    els.stepForm.elements.id.value = "";
    els.stepForm.elements.section_id.value = selected?.id || "";
    els.stepForm.elements.sort_order.value = ((selected?.steps?.length || 0) + 1) * 10;
    els.stepForm.elements.is_published.checked = true;
  }

  async function handleSectionSave(event) {
    event.preventDefault();
    if (!supabaseClient) return showToast("Supabase no está configurado.", "danger");
    if (!(await ensureApprovedAdmin())) return;

    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    const previousText = submitButton?.textContent;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Guardando...";
    }

    const formData = new FormData(event.currentTarget);
    const id = formData.get("id");
    const title = String(formData.get("title") || "").trim();
    if (!title) {
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = previousText; }
      return showToast("La sección necesita un título.", "warning");
    }
    const payload = {
      title,
      slug: slugify(formData.get("slug") || title),
      icon: String(formData.get("icon") || "").trim() || null,
      sort_order: Number(formData.get("sort_order") || 0),
      summary: String(formData.get("summary") || "").trim(),
      is_published: Boolean(formData.get("is_published")),
      updated_at: new Date().toISOString()
    };
    try {
      const query = id
        ? supabaseClient.from("manual_sections").update(payload).eq("id", id).select("id").single()
        : supabaseClient.from("manual_sections").insert(payload).select("id").single();
      const { data, error } = await withTimeout(query, 15000, "El guardado de la sección");
      if (error) throw error;
      state.activeAdminSectionId = data?.id || id || state.activeAdminSectionId;
      state.activeAdminStepId = null;
      state.adminSectionDraft = false;
      state.adminStepDraft = false;
      showToast(id ? "Sección actualizada." : "Nueva sección guardada.");
      await loadManual();
    } catch (error) {
      console.error("Error guardando sección", error);
      showToast(getDbErrorMessage(error, "No se pudo guardar la sección."), "danger");
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = previousText;
      }
    }
  }

  async function handleStepSave(event) {
    event.preventDefault();
    if (!supabaseClient) return showToast("Supabase no está configurado.", "danger");
    if (!(await ensureApprovedAdmin())) return;

    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    const previousText = submitButton?.textContent;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Guardando...";
    }

    const formData = new FormData(event.currentTarget);
    const id = formData.get("id");
    const sectionId = formData.get("section_id") || state.activeAdminSectionId;
    if (!sectionId) {
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = previousText; }
      return showToast("Seleccioná una sección primero.", "warning");
    }
    const title = String(formData.get("title") || "").trim();
    if (!title) {
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = previousText; }
      return showToast("El paso necesita un título.", "warning");
    }
    const payload = {
      section_id: sectionId,
      title,
      body: String(formData.get("body") || "").trim(),
      bullets: linesToArray(formData.get("bullets")),
      warnings: linesToArray(formData.get("warnings")),
      checklist: linesToArray(formData.get("checklist")),
      sort_order: Number(formData.get("sort_order") || 0),
      is_critical: Boolean(formData.get("is_critical")),
      is_published: Boolean(formData.get("is_published")),
      updated_at: new Date().toISOString()
    };
    try {
      const query = id
        ? supabaseClient.from("manual_steps").update(payload).eq("id", id).select("id").single()
        : supabaseClient.from("manual_steps").insert(payload).select("id").single();
      const { data, error } = await withTimeout(query, 15000, "El guardado del paso");
      if (error) throw error;
      state.activeAdminStepId = data?.id || id || state.activeAdminStepId;
      state.adminStepDraft = false;
      showToast(id ? "Paso actualizado." : "Nuevo paso guardado.");
      await loadManual();
    } catch (error) {
      console.error("Error guardando paso", error);
      showToast(getDbErrorMessage(error, "No se pudo guardar el paso."), "danger");
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = previousText;
      }
    }
  }


  async function deleteCurrentSection() {
    if (!supabaseClient || !(await ensureApprovedAdmin())) return showToast("Iniciá sesión como administrador para eliminar.", "danger");
    const section = state.sections.find(item => item.id === state.activeAdminSectionId);
    if (!section) return showToast("Seleccioná una sección para eliminar.", "warning");
    if (!confirm(`Vas a eliminar la sección "${section.title}" y todos sus pasos. Esta acción no se puede deshacer. ¿Continuar?`)) return;
    const { error } = await supabaseClient.from("manual_sections").delete().eq("id", section.id);
    if (error) return showToast(getDbErrorMessage(error, "No se pudo eliminar la sección."), "danger");
    state.activeAdminSectionId = null;
    state.activeAdminStepId = null;
    state.adminSectionDraft = false;
    state.adminStepDraft = false;
    clearSectionForm();
    clearStepForm();
    showToast("Sección eliminada.");
    await loadManual();
  }

  async function deleteCurrentStep() {
    if (!supabaseClient || !(await ensureApprovedAdmin())) return showToast("Iniciá sesión como administrador para eliminar.", "danger");
    const section = state.sections.find(item => item.id === state.activeAdminSectionId);
    const step = section?.steps?.find(item => item.id === state.activeAdminStepId || item.id === els.stepForm.elements.id.value);
    if (!step) return showToast("Seleccioná un paso para eliminar.", "warning");
    if (!confirm(`Vas a eliminar el paso "${step.title}". Esta acción no se puede deshacer. ¿Continuar?`)) return;
    const { error } = await supabaseClient.from("manual_steps").delete().eq("id", step.id);
    if (error) return showToast(getDbErrorMessage(error, "No se pudo eliminar el paso."), "danger");
    state.activeAdminStepId = null;
    state.adminStepDraft = false;
    clearStepForm();
    showToast("Paso eliminado.");
    await loadManual();
  }

  async function renderUsers() {
    if (!supabaseClient || !isSuperAdmin()) {
      els.userList.innerHTML = `<p class="microcopy">Solo un super admin puede aprobar usuarios.</p>`;
      return;
    }
    const { data, error } = await supabaseClient
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) {
      els.userList.innerHTML = `<p class="microcopy">${escapeHtml(error.message)}</p>`;
      return;
    }
    els.userList.innerHTML = "";
    (data || []).forEach(profile => {
      const row = document.createElement("div");
      row.className = "user-row";
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(profile.full_name || profile.email || "Sin nombre")}</strong>
          <p class="microcopy">${escapeHtml(profile.email || "")}</p>
          <span class="badge ${escapeHtml(profile.status)}">${escapeHtml(profile.status)}</span>
          <span class="badge">${escapeHtml(profile.role)}</span>
        </div>
        <div class="user-actions">
          <button class="secondary-button small" data-action="approve">Aprobar admin</button>
          <button class="secondary-button small" data-action="super">Hacer super admin</button>
          <button class="ghost-button small" data-action="suspend">Suspender</button>
        </div>
      `;
      row.querySelector('[data-action="approve"]').addEventListener("click", () => updateProfile(profile.id, { role: "admin", status: "approved", approved: true }));
      row.querySelector('[data-action="super"]').addEventListener("click", () => updateProfile(profile.id, { role: "super_admin", status: "approved", approved: true }));
      row.querySelector('[data-action="suspend"]').addEventListener("click", () => updateProfile(profile.id, { status: "suspended", approved: false }));
      els.userList.appendChild(row);
    });
  }

  async function updateProfile(id, payload) {
    if (!supabaseClient || !isSuperAdmin()) return;
    const { error } = await supabaseClient.from("profiles").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) return showToast(error.message, "danger");
    showToast("Usuario actualizado.");
    await renderUsers();
  }

  async function seedManualToSupabase() {
    if (!supabaseClient || !(await ensureApprovedAdmin())) return showToast("Iniciá sesión como administrador para cargar contenido.", "danger");
    if (!confirm("Esto sincroniza el manual base. Si una sección ya existe, reemplaza sus pasos base. ¿Continuar?")) return;

    try {
      for (const section of seed) {
        const sectionPayload = {
          slug: section.slug,
          title: section.title,
          icon: section.icon || null,
          summary: section.summary || "",
          sort_order: section.sort_order || 0,
          is_published: section.is_published !== false,
          updated_at: new Date().toISOString()
        };
        const { data: upserted, error: sectionError } = await supabaseClient
          .from("manual_sections")
          .upsert(sectionPayload, { onConflict: "slug" })
          .select("id")
          .single();
        if (sectionError) throw sectionError;

        const { error: deleteError } = await supabaseClient
          .from("manual_steps")
          .delete()
          .eq("section_id", upserted.id);
        if (deleteError) throw deleteError;

        const stepPayloads = (section.steps || []).map((step, index) => ({
          section_id: upserted.id,
          title: step.title,
          body: step.body || "",
          bullets: step.bullets || [],
          warnings: step.warnings || [],
          checklist: step.checklist || [],
          sort_order: step.sort_order ?? (index + 1) * 10,
          is_critical: Boolean(step.is_critical),
          is_published: step.is_published !== false
        }));
        if (stepPayloads.length) {
          const { error: stepError } = await supabaseClient.from("manual_steps").insert(stepPayloads);
          if (stepError) throw stepError;
        }
      }
      showToast("Manual base cargado en Supabase.");
      await loadManual();
    } catch (error) {
      console.error(error);
      showToast(error.message || "No se pudo cargar el manual base.", "danger");
    }
  }

  function bindEvents() {
    els.menuToggle.addEventListener("click", () => els.sidebar.classList.toggle("open"));
    els.searchInput.addEventListener("input", applySearch);
    els.resetProgressBtn.addEventListener("click", () => {
      state.progress.clear();
      saveProgress();
      renderApp();
    });
    els.startBtn.addEventListener("click", () => state.sections[0] && document.getElementById(state.sections[0].slug)?.scrollIntoView({ behavior: "smooth" }));
    els.openChecklistBtn.addEventListener("click", () => document.getElementById("pisos-residuos-cierre")?.scrollIntoView({ behavior: "smooth" }));
    els.trainingModeBtn.addEventListener("click", () => document.body.classList.toggle("training-mode"));
    els.adminOpenBtn.addEventListener("click", openAdminModal);
    els.closeAdminModal.addEventListener("click", closeAdminModal);
    els.adminModal.addEventListener("click", event => {
      if (event.target === els.adminModal) closeAdminModal();
    });
    els.modulePicker.addEventListener("change", renderDecisionTool);
    els.sectionForm.elements.title.addEventListener("input", () => {
      if (!state.adminSectionDraft) return;
      const slugInput = els.sectionForm.elements.slug;
      const nextSlug = slugify(els.sectionForm.elements.title.value);
      const userDidNotEditSlug = slugInput.dataset.manual !== "true";
      if (userDidNotEditSlug) {
        slugInput.value = nextSlug;
        slugInput.dataset.lastAutoSlug = nextSlug;
      }
    });
    els.sectionForm.elements.slug.addEventListener("input", () => {
      if (state.adminSectionDraft) els.sectionForm.elements.slug.dataset.manual = "true";
    });

    $$('[data-auth-tab]').forEach(button => button.addEventListener("click", () => setActiveAuthTab(button.dataset.authTab)));
    $$('[data-admin-view]').forEach(button => button.addEventListener("click", () => setAdminView(button.dataset.adminView)));

    els.loginForm.addEventListener("submit", handleLogin);
    els.signupForm.addEventListener("submit", handleSignup);
    els.recoverForm.addEventListener("submit", handleRecover);
    els.passwordUpdateForm.addEventListener("submit", handlePasswordUpdate);
    els.sectionForm.addEventListener("submit", handleSectionSave);
    els.stepForm.addEventListener("submit", handleStepSave);
    els.newSectionBtn.addEventListener("click", startNewSection);
    els.newStepBtn.addEventListener("click", startNewStep);
    els.seedButton.addEventListener("click", seedManualToSupabase);
    if (els.deleteSectionBtn) els.deleteSectionBtn.addEventListener("click", deleteCurrentSection);
    if (els.deleteStepBtn) els.deleteStepBtn.addEventListener("click", deleteCurrentStep);

    els.logoutBtn.addEventListener("click", async () => {
      try {
        if (supabaseClient) await withTimeout(supabaseClient.auth.signOut(), 6500, "El cierre de sesión");
      } catch (error) {
        console.warn("No se pudo cerrar la sesión remota, se limpia la sesión local.", error);
        try { await supabaseClient.auth.signOut({ scope: "local" }); } catch (_) {}
      }
      clearLocalAuthState();
      state.session = null;
      state.profile = null;
      els.authPanel.hidden = false;
      els.adminDashboard.hidden = true;
      setActiveAuthTab("login");
      showToast("Sesión cerrada.");
    });
  }

  async function initAuth() {
    if (!supabaseClient) return;
    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        state.session = null;
        state.profile = null;
      } else if (session?.user) {
        state.session = session;
      }

      if (event === "PASSWORD_RECOVERY") {
        openAdminModal();
        els.authPanel.hidden = false;
        els.adminDashboard.hidden = true;
        $$(".auth-form", els.authPanel).forEach(form => form.classList.remove("active"));
        els.passwordUpdateForm.hidden = false;
        els.passwordUpdateForm.classList.add("active");
        return;
      }
      if (["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED", "TOKEN_REFRESHED", "INITIAL_SESSION"].includes(event)) {
        setTimeout(() => refreshAuthUI(), 0);
      }
    });
    await handleRecoveryCode();
  }

  async function init() {
    bindEvents();
    await initAuth();
    await loadManual();
    await refreshAuthUI();
  }

  init();
})();
