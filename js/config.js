// Configuração de conexão com o Supabase.
// A chave abaixo é a chave pública ("anon/publishable") — ela só permite o que
// as políticas de RLS do banco liberarem (ver supabase/schema.sql), nunca dá
// acesso de administrador.
export const SUPABASE_URL = "https://alvehvpfhiceqksuypge.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_tWFi4RTb-SxrWJccsAhjqg_zOqdGAQb";

// Domínio de e-mail aceito no login (validado também no banco, via trigger).
export const DOMINIO_PERMITIDO = "@passarelli.com.br";
