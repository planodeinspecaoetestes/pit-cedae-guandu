# Controle PIT — CEDAE Guandu

Painel interno de conferência de documentos de qualidade (PIT — Plano de Inspeção e Teste)
por equipamento e fornecedor, com geração de texto de cobrança para pendências.

## Estrutura

```
index.html       # estrutura da página
css/styles.css   # estilos
js/config.js     # configuração de conexão com o Supabase (chave pública/anon)
js/app.js        # lógica: autenticação, leitura/edição de dados, renderização e exportação para Excel
```

## Dados

Os dados ficam no Supabase (projeto `pit-cedae-guandu`), nas tabelas `fornecedores`,
`equipamentos` e `pit_items`. O acesso de leitura e edição exige login por e-mail
(`@passarelli.com.br`), validado tanto no front quanto por regras de segurança (RLS)
no banco. Cada item do PIT pode ser atualizado direto pelo painel (botão "Marcar / atualizar").

O botão **"Gerar planilha atualizada (.xlsx)"** monta o arquivo Excel na hora, no
próprio navegador (biblioteca SheetJS), sempre com os dados que estão no Supabase
naquele momento — nada fica salvo no repositório, então não há arquivo estático
com dados sensíveis neste GitHub público.

## Publicação

Este repositório é publicado via GitHub Pages (branch `main`, pasta raiz).
