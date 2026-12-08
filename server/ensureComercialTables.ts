/**
 * Garante que as tabelas do estado comercial existam no formato que o
 * sistema usa (status das unidades, dados de venda, histórico,
 * cancelamentos e propostas comerciais).
 *
 * Roda a cada inicialização do servidor e é seguro repetir:
 *  - tabela que não existe: é criada;
 *  - tabela que existe no formato certo: não é tocada;
 *  - tabela que existe em formato antigo e incompatível: é RENOMEADA para
 *    "<nome>_legado_<data>" (nenhum dado é apagado) e uma nova é criada.
 */

type TabelaEsperada = {
  nome: string;
  /** Colunas que o código lê e grava. */
  colunas: string[];
  /** true quando a coluna "id" precisa ser texto (UUID). */
  idTexto?: boolean;
  /** Coluna que precisa ser única (usada no "salvar ou atualizar"). */
  colunaUnica?: string;
  criar: string;
};

const TABELAS: TabelaEsperada[] = [
  {
    nome: "unidades_status",
    colunas: ["unidadeId", "status", "updatedAt"],
    colunaUnica: "unidadeId",
    criar: `
      CREATE TABLE IF NOT EXISTS unidades_status (
        unidadeId VARCHAR(50) NOT NULL,
        status ENUM('disponivel','reservado','vendido') NOT NULL DEFAULT 'disponivel',
        updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (unidadeId)
      )`,
  },
  {
    nome: "vendas_unidades",
    colunas: [
      "unidadeId", "comprador", "cpf", "telefone", "imobiliaria", "corretor",
      "dataAssinatura", "valorSemDocumentacao", "valorFinanciamento", "fgts",
      "entrada", "observacoes", "updatedAt",
    ],
    colunaUnica: "unidadeId",
    criar: `
      CREATE TABLE IF NOT EXISTS vendas_unidades (
        unidadeId VARCHAR(50) NOT NULL,
        comprador VARCHAR(255) NOT NULL,
        cpf VARCHAR(30),
        telefone VARCHAR(30),
        imobiliaria VARCHAR(255) NOT NULL,
        corretor VARCHAR(255) NOT NULL,
        dataAssinatura VARCHAR(30) NOT NULL,
        valorSemDocumentacao INT NOT NULL,
        valorFinanciamento INT NOT NULL,
        fgts INT NOT NULL,
        entrada INT NOT NULL,
        observacoes TEXT,
        updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (unidadeId)
      )`,
  },
  {
    nome: "logs_comerciais",
    colunas: ["id", "unidade", "statusAnterior", "statusNovo", "usuario", "detalhes", "tipo", "motivo", "data"],
    idTexto: true,
    criar: `
      CREATE TABLE IF NOT EXISTS logs_comerciais (
        id VARCHAR(64) NOT NULL,
        unidade VARCHAR(50) NOT NULL,
        statusAnterior VARCHAR(50) NOT NULL,
        statusNovo VARCHAR(50) NOT NULL,
        usuario VARCHAR(255) NOT NULL,
        detalhes TEXT,
        tipo VARCHAR(30),
        motivo TEXT,
        data TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      )`,
  },
  {
    nome: "cancelamentos_reservas",
    colunas: ["id", "unidadeId", "unidadeNumero", "motivo", "observacoes", "usuario", "dadosReservaAnterior", "data"],
    idTexto: true,
    criar: `
      CREATE TABLE IF NOT EXISTS cancelamentos_reservas (
        id VARCHAR(64) NOT NULL,
        unidadeId VARCHAR(50) NOT NULL,
        unidadeNumero VARCHAR(50) NOT NULL,
        motivo TEXT NOT NULL,
        observacoes TEXT,
        usuario VARCHAR(255) NOT NULL,
        dadosReservaAnterior TEXT,
        data TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      )`,
  },
  {
    nome: "propostas_comerciais",
    colunas: [
      "id", "unidadeId", "unidadeNumero", "comprador", "cpf", "telefone", "imobiliaria",
      "corretor", "valorBase", "tipoValor", "entrada", "financiamento", "fgts",
      "observacoes", "dataGeracao",
    ],
    idTexto: true,
    criar: `
      CREATE TABLE IF NOT EXISTS propostas_comerciais (
        id VARCHAR(64) NOT NULL,
        unidadeId VARCHAR(50) NOT NULL,
        unidadeNumero VARCHAR(50) NOT NULL,
        comprador VARCHAR(255) NOT NULL,
        cpf VARCHAR(30),
        telefone VARCHAR(30),
        imobiliaria VARCHAR(255) NOT NULL,
        corretor VARCHAR(255) NOT NULL,
        valorBase INT NOT NULL,
        tipoValor VARCHAR(80) NOT NULL,
        entrada INT NOT NULL,
        financiamento INT NOT NULL,
        fgts INT NOT NULL,
        observacoes TEXT,
        dataGeracao TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      )`,
  },
];

export type ResultadoTabela = {
  tabela: string;
  acao: "criada" | "ok" | "recriada" | "indice_adicionado" | "erro";
  detalhe?: string;
};

function carimbo() {
  return new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
}

export async function ensureComercialTables(databaseUrl = process.env.DATABASE_URL): Promise<ResultadoTabela[]> {
  const resultados: ResultadoTabela[] = [];
  if (!databaseUrl) return resultados;

  const mysql = await import("mysql2/promise");
  let conn: Awaited<ReturnType<typeof mysql.createConnection>> | null = null;

  try {
    conn = await mysql.createConnection(databaseUrl);

    for (const tabela of TABELAS) {
      try {
        const [colunasRows] = await conn.query(
          `SELECT COLUMN_NAME AS nome, DATA_TYPE AS tipo
             FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
          [tabela.nome],
        );
        const existentes = colunasRows as { nome: string; tipo: string }[];

        if (existentes.length === 0) {
          await conn.query(tabela.criar);
          resultados.push({ tabela: tabela.nome, acao: "criada" });
          continue;
        }

        const nomes = new Set(existentes.map((c) => c.nome.toLowerCase()));
        const faltando = tabela.colunas.filter((c) => !nomes.has(c.toLowerCase()));
        const tipoId = existentes.find((c) => c.nome.toLowerCase() === "id")?.tipo.toLowerCase();
        const idIncompativel = Boolean(tabela.idTexto && tipoId && !["varchar", "char"].includes(tipoId));

        if (faltando.length > 0 || idIncompativel) {
          // Formato antigo: guarda a tabela com outro nome e cria a nova.
          const legado = `${tabela.nome}_legado_${carimbo()}`;
          await conn.query(`RENAME TABLE \`${tabela.nome}\` TO \`${legado}\``);
          await conn.query(tabela.criar);
          resultados.push({
            tabela: tabela.nome,
            acao: "recriada",
            detalhe: `formato antigo guardado em ${legado}` +
              (faltando.length ? ` (faltavam: ${faltando.join(", ")})` : "") +
              (idIncompativel ? " (coluna id não era texto)" : ""),
          });
          continue;
        }

        if (tabela.colunaUnica) {
          // O "salvar ou atualizar" depende de a coluna ser única.
          const [indices] = await conn.query(
            `SELECT INDEX_NAME AS indice
               FROM information_schema.STATISTICS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0
              GROUP BY INDEX_NAME
             HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = ?`,
            [tabela.nome, tabela.colunaUnica],
          );
          if ((indices as unknown[]).length === 0) {
            await conn.query(
              `ALTER TABLE \`${tabela.nome}\` ADD UNIQUE KEY \`${tabela.nome}_${tabela.colunaUnica}_unico\` (\`${tabela.colunaUnica}\`)`,
            );
            resultados.push({ tabela: tabela.nome, acao: "indice_adicionado" });
            continue;
          }
        }

        resultados.push({ tabela: tabela.nome, acao: "ok" });
      } catch (err) {
        resultados.push({
          tabela: tabela.nome,
          acao: "erro",
          detalhe: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } catch (err) {
    console.warn("[Database] ensureComercialTables: não foi possível conectar:", err);
    return resultados;
  } finally {
    await conn?.end().catch(() => {});
  }

  for (const r of resultados) {
    const texto = `[Database] estado comercial: ${r.tabela} → ${r.acao}${r.detalhe ? ` (${r.detalhe})` : ""}`;
    if (r.acao === "erro") console.error(texto);
    else if (r.acao !== "ok") console.log(texto);
  }
  return resultados;
}
