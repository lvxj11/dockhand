// Package auth implements single-user password hashing for dockhand.
package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
)

const (
	hashScheme     = "pbkdf2-sha256"
	hashIterations = 600000
	hashKeyLength  = 32
	hashSaltLength = 16
)

// HashPassword derives a PBKDF2-HMAC-SHA256 hash from password using a random salt.
func HashPassword(password string) (string, error) {
	salt := make([]byte, hashSaltLength)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, hashIterations, hashKeyLength)
	if err != nil {
		return "", err
	}
	enc := base64.RawStdEncoding
	return fmt.Sprintf("%s$%d$%s$%s", hashScheme, hashIterations, enc.EncodeToString(salt), enc.EncodeToString(key)), nil
}

// ValidateHash checks that encoded is a well-formed hash string.
func ValidateHash(encoded string) error {
	_, _, _, err := parseHash(encoded)
	return err
}

// VerifyPassword reports whether password matches encoded.
func VerifyPassword(encoded, password string) bool {
	salt, iter, want, err := parseHash(encoded)
	if err != nil {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, iter, len(want))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(got, want) == 1
}

// VerifyPlain compares a plaintext configured password in constant time.
func VerifyPlain(configured, password string) bool {
	return subtle.ConstantTimeCompare([]byte(configured), []byte(password)) == 1
}

func parseHash(encoded string) (salt []byte, iter int, key []byte, err error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 4 || parts[0] != hashScheme {
		return nil, 0, nil, fmt.Errorf("密码哈希格式无效")
	}
	iter, err = strconv.Atoi(parts[1])
	if err != nil || iter < 10000 || iter > 10000000 {
		return nil, 0, nil, fmt.Errorf("密码哈希迭代次数无效")
	}
	enc := base64.RawStdEncoding
	salt, err = enc.DecodeString(parts[2])
	if err != nil || len(salt) < 8 {
		return nil, 0, nil, fmt.Errorf("密码哈希盐值无效")
	}
	key, err = enc.DecodeString(parts[3])
	if err != nil || len(key) < 16 {
		return nil, 0, nil, fmt.Errorf("密码哈希值无效")
	}
	return salt, iter, key, nil
}
