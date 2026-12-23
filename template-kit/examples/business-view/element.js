const tag = "__ELEMENT__";
if (!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {
  #context;
  #request = 0;
  #started = false;
  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      :host{display:block;color:#143a39;background:#f4f8f6;font:15px system-ui;padding:20px}
      h2{margin:0 0 16px;font-size:23px}form{display:flex;flex-wrap:wrap;gap:8px;align-items:end}
      input,button{display:block;font:inherit;border:1px solid #769390;padding:9px;border-radius:7px}
      button{color:white;background:#12675c;cursor:pointer}section{overflow:auto;margin-top:18px}
      table{border-collapse:collapse;width:100%;background:white}th,td{text-align:left;padding:10px;border-bottom:1px solid #d5e0dc}
      .bar-chart{display:flex;gap:18px;min-height:235px;align-items:end;padding:12px}
      .bar-item{display:flex;flex-direction:column;justify-content:end;align-items:center;min-width:85px;height:210px}
      .bar{background:#147b70;min-width:46px;border-radius:5px 5px 0 0}.bar-label,.bar-value{padding:5px}
      details{margin:16px 0}summary{cursor:pointer}
    </style><h2>Ventes par catégorie</h2><form>
      <label>Catégorie facultative<input name="categorie" maxlength="200"></label>
      <button>Actualiser</button></form><section role="status" aria-live="polite"></section>`;
    root.querySelector("form").onsubmit = (e) => { e.preventDefault(); this.load(); };
  }
  set onirtechContext(value) {
    this.#context = value;
    if (!value) {
      this.#request++;
      this.#started = false;
      this.shadowRoot.querySelector("section").replaceChildren();
    }
    this.start();
  }
  get onirtechContext() { return this.#context; }
  connectedCallback() { this.start(); }
  disconnectedCallback() { this.#request++; this.#started = false; }
  start() {
    if (this.isConnected && this.#context?.data && !this.#started) {
      this.#started = true;
      this.load();
    }
  }
  async load() {
    const token = ++this.#request;
    const out = this.shadowRoot.querySelector("section");
    const categorie = this.shadowRoot.querySelector("input").value.trim();
    out.textContent = "Chargement…";
    try {
      const result = await this.#context.data.load("ventes", { inputs: categorie ? { categorie } : {} });
      if (token !== this.#request) return;
      if (result.status !== "ok") throw new Error();
      const data = result.data;
      const table = renderBusinessViewTable(data);
      const n = data.columns.findIndex((c) => c.key === "total");
      const graph = "__MODE__" === "graph" && data.rowCount > 0 && n >= 0 &&
        data.columns.some((c) => c.key === "categorie") &&
        data.rows.every((row) => row[n] != null && Number.isFinite(Number(row[n])) && Number(row[n]) >= 0);
      out.innerHTML = graph ? renderBusinessViewGraph(data, "categorie", "total") +
        '<details><summary>Lire le tableau</summary>' + table + '</details>' : table;
      if (graph && data.truncated) out.insertAdjacentText("afterbegin", "Résultats partiels.");
    } catch {
      if (token === this.#request) out.textContent = "Impossible de charger les ventes. Vérifiez le filtre ou le lien publié.";
    }
  }
});
