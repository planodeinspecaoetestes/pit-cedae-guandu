# Controle PIT — CEDAE Guandu

Painel interno de conferência de documentos de qualidade (PIT — Plano de Inspeção e Teste)
por equipamento e fornecedor, com geração de texto de cobrança para pendências.

## Estrutura

```
index.html       # estrutura da página
css/styles.css   # estilos
js/config.js     # configuração de conexão com o Supabase (chave pública/anon)
js/app.js        # lógica: autenticação, leitura de dados e renderização
```

## Dados

Os dados ficam no Supabase (projeto `pit-cedae-guandu`), nas tabelas `fornecedores`,
`equipamentos` e `pit_items`. O acesso de leitura exige login por e-mail
(`@passarelli.com.br`), validado tanto no front quanto por regras de segurança (RLS)
no banco.

## Publicação

Este repositório é publicado via GitHub Pages (branch `main`, pasta raiz).
