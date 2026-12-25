// Synthetic organization template. Only the platform bridge is used.
class AccountProbe extends HTMLElement {
  set onirtechContext(ctx) {
    this.ctx = ctx;
    const button = (label, action) => {
      const el = document.createElement("button");
      el.textContent = label;
      el.onclick = action;
      return el;
    };
    const history = document.createElement("section");
    for (const message of ctx.state.messages ?? []) {
      const p = document.createElement("p");
      p.textContent = message.content;
      history.append(p);
    }
    const status = document.createElement("output");
    status.id = "probe-result";
    this.replaceChildren(history, status);
    if (!ctx.state.account?.authenticated) return;
    this.append(
      button("Se déconnecter", () => {
        void ctx.actions.logoutAppUser();
      }),
      button("Mon profil", () => ctx.actions.openAccountProfile()),
      button("Sécurité du compte", () => ctx.actions.openAccountSecurity()),
      button("Lire le profil", async () => {
        const result = await ctx.actions.loadAccountProfile();
        status.textContent = result.status === "ok" ? "Profil autorisé" : "Profil refusé";
      }),
    );
  }
  get onirtechContext() {
    return this.ctx;
  }
}
customElements.define("onirtech-template-account-m05-iframe", AccountProbe);
