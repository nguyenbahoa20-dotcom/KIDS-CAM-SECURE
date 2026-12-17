\getenv app_password APP_DB_PASSWORD
CREATE ROLE kidscam_app LOGIN PASSWORD :'app_password';
GRANT CONNECT ON DATABASE kidscam TO kidscam_app;
GRANT USAGE ON SCHEMA public TO kidscam_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
