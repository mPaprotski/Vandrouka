//go:build !linux

package planner

func startMatrixProfile(int) func() { return func() {} }
