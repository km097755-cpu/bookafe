// Gera catalogo.js (preços que o SERVIDOR do Pix considera verdadeiros) a partir
// da ÁREA DE EDIÇÃO do ../index.html. Assim o preço nasce em um lugar só.
//
//   npm run sync          reescreve catalogo.js
//   npm run sync -- --check   só confere (falha se estiver desatualizado; roda no npm test)
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const HTML = new URL("../index.html", import.meta.url);
const SAIDA = new URL("./catalogo.js", import.meta.url);

// mesma regra do index.html (função slug + id do item)
const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function lerCardapio() {
  const html = readFileSync(HTML, "utf8");
  const ini = html.indexOf("var CARDAPIO");
  const fim = html.indexOf("FIM DA ÁREA DE EDIÇÃO");
  if (ini < 0 || fim < 0 || fim < ini) throw new Error("Não achei o CARDAPIO na ÁREA DE EDIÇÃO do index.html.");
  const trecho = html.slice(ini, fim).replace(/\/\*[\s\S]*$/, ""); // tira o comentário do marcador
  const ctx = vm.createContext({});
  vm.runInContext(trecho + "\nthis.CARDAPIO = CARDAPIO;", ctx);
  return ctx.CARDAPIO;
}

export function montarCatalogo(cardapio = lerCardapio()) {
  const cat = {};
  for (const c of cardapio) {
    for (const it of c.itens) {
      const id = slug(c.categoria + "-" + it.nome);
      if (cat[id]) throw new Error("Item repetido no cardápio: " + id);
      const cents = Math.round(Number(it.preco) * 100);
      if (!Number.isInteger(cents) || cents < 1) throw new Error("Preço inválido em " + id);
      cat[id] = { nome: String(it.nome), cents, esgotado: !!it.esgotado };
    }
  }
  return cat;
}

export function gerarArquivo(cat = montarCatalogo()) {
  return "// GERADO por sync-catalogo.mjs a partir do index.html. NÃO edite à mão: rode  npm run sync\n" +
    "// Preços em centavos que o servidor usa para cobrar. O navegador manda só {id, q}.\n" +
    "export const CATALOGO = " + JSON.stringify(cat, null, 2) + ";\n";
}

if (process.argv[1] && process.argv[1].endsWith("sync-catalogo.mjs")) {
  const novo = gerarArquivo();
  if (process.argv.includes("--check")) {
    let atual = "";
    try { atual = readFileSync(SAIDA, "utf8"); } catch (e) { /* não existe */ }
    if (atual !== novo) { console.error("catalogo.js está desatualizado em relação ao index.html. Rode: npm run sync"); process.exit(1); }
    console.log("catalogo.js confere com o index.html.");
  } else {
    writeFileSync(SAIDA, novo);
    console.log("catalogo.js atualizado (" + Object.keys(montarCatalogo()).length + " itens).");
  }
}
