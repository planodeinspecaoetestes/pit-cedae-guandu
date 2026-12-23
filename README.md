# Controle PIT — CEDAE Guandu

Painel interno de conferência de documentos de qualidade (PIT — Plano de Inspeção e Teste)
por equipamento e fornecedor, com geração de texto de cobrança para pendências.

## Estrutura

```
index.html                        # estrutura da página
css/styles.css                    # estilos
js/config.js                      # configuração de conexão com o Supabase (chave pública/anon)
js/app.js                         # lógica: autenticação, leitura/edição de dados e renderização
planilha/PIT-CEDAE-Guandu.xlsx    # exportação em Excel (snapshot) dos dados
```

## Dados

Os dados ficam no Supabase (projeto `pit-cedae-guandu`), nas tabelas `fornecedores`,
`equipamentos` e `pit_items`. O acesso de leitura e edição exige login por e-mail
(`@passarelli.com.br`), validado tanto no front quanto por regras de segurança (RLS)
no banco. Cada item do PIT pode ser atualizado direto pelo painel (botão "Marcar / atualizar").

**Atenção:** este repositório é público, e o arquivo `planilha/PIT-CEDAE-Guandu.xlsx`
contém dados sensíveis (e-mails de fornecedores e observações de não conformidade).
Isso foi uma decisão explícita do responsável pelo projeto. O Supabase é a fonte de
verdade; o .xlsx é apenas uma exportação pontual, não atualizada automaticamente.

## Publicação

Este repositório é publicado via GitHub Pages (branch `main`, pasta raiz).
